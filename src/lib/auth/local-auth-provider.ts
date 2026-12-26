import { AuthProvider, AuthResult, LoginCredentials } from '@/lib/auth/auth-provider';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { createLocalSessionRecord, isSessionExpired } from '@/lib/auth/session';
import { DEMO_INITIAL_PASSWORDS } from '@/lib/demo/seed-data';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { AuthSession, CredentialRecord, UserAccount } from '@/lib/types';

/**
 * DEVELOPMENT-ONLY local authentication provider.
 *
 * SECURITY NOTICE:
 * - Passwords are stored exclusively as salted PBKDF2-SHA256 hashes (never plaintext).
 * - There is intentionally NO API to retrieve or reveal existing passwords.
 * - Client-side authentication stored in localStorage is NOT secure for production.
 * - Replace this provider with SupabaseAuthProvider (implementing AuthProvider) before
 *   handling real user accounts or pharmacy records.
 */
export class LocalAuthProvider implements AuthProvider {
  readonly kind = 'local_demo' as const;

  private readCredentials(): CredentialRecord[] {
    return storageAdapter.get<CredentialRecord[]>(STORAGE_KEYS.credentials) ?? [];
  }

  private writeCredentials(items: CredentialRecord[]): void {
    storageAdapter.set(STORAGE_KEYS.credentials, items);
  }

  async ensureCredentialsSeeded(): Promise<void> {
    if (typeof window === 'undefined') return;
    const existing = this.readCredentials();
    const existingIds = new Set(existing.map((c) => c.userId));
    const users = storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
    const additions: CredentialRecord[] = [];
    const now = new Date().toISOString();

    for (const seed of DEMO_INITIAL_PASSWORDS) {
      if (existingIds.has(seed.userId)) continue;
      if (!users.some((u) => u.id === seed.userId)) continue;
      const passwordHash = await hashPassword(seed.initialPassword);
      additions.push({
        userId: seed.userId,
        email: seed.email.toLowerCase(),
        passwordHash,
        updatedAt: now,
      });
    }

    if (additions.length > 0) {
      this.writeCredentials([...existing, ...additions]);
    }
  }

  async login(credentials: LoginCredentials): Promise<AuthResult> {
    await this.ensureCredentialsSeeded();

    const email = credentials.email.trim().toLowerCase();
    const users = storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
    const user = users.find((u) => u.email.toLowerCase() === email);

    if (!user) {
      return {
        success: false,
        error: 'Invalid email or password.',
      };
    }

    const cred = this.readCredentials().find(
      (c) => c.userId === user.id || c.email.toLowerCase() === email,
    );

    if (!cred) {
      return {
        success: false,
        error: 'No password has been configured for this account. Contact the Super Admin.',
      };
    }

    const valid = await verifyPassword(credentials.password, cred.passwordHash);
    if (!valid) {
      return {
        success: false,
        error: 'Invalid email or password.',
      };
    }

    if (user.status === 'revoked' || user.status === 'inactive') {
      return {
        success: false,
        error: `This account is currently ${user.status}. Contact the Super Admin.`,
      };
    }

    const session = createLocalSessionRecord({
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      roleId: user.roleId,
      pharmacyId: user.pharmacyId,
    });

    storageAdapter.set(STORAGE_KEYS.auth, session);

    const updatedUsers = users.map((u) =>
      u.id === user.id ? { ...u, lastLoginAt: session.issuedAt, updatedAt: session.issuedAt } : u,
    );
    storageAdapter.set(STORAGE_KEYS.users, updatedUsers);

    return {
      success: true,
      session,
      user: { ...user, lastLoginAt: session.issuedAt },
    };
  }

  async logout(): Promise<void> {
    storageAdapter.remove(STORAGE_KEYS.auth);
  }

  async getSession(): Promise<{ session: AuthSession | null; expired: boolean }> {
    const session = storageAdapter.get<AuthSession>(STORAGE_KEYS.auth);
    if (!session) return { session: null, expired: false };

    if (isSessionExpired(session)) {
      storageAdapter.remove(STORAGE_KEYS.auth);
      return { session: null, expired: true };
    }

    // Re-sync live user role/status so role or status changes apply immediately on refresh.
    const users = storageAdapter.get<UserAccount[]>(STORAGE_KEYS.users) ?? [];
    const liveUser = users.find((u) => u.id === session.userId);
    if (!liveUser || liveUser.status === 'revoked' || liveUser.status === 'inactive') {
      storageAdapter.remove(STORAGE_KEYS.auth);
      return { session: null, expired: false };
    }

    const syncedSession: AuthSession = {
      ...session,
      fullName: liveUser.fullName,
      email: liveUser.email,
      roleId: liveUser.roleId,
      pharmacyId: liveUser.pharmacyId,
    };

    if (
      syncedSession.fullName !== session.fullName ||
      syncedSession.email !== session.email ||
      syncedSession.roleId !== session.roleId ||
      syncedSession.pharmacyId !== session.pharmacyId
    ) {
      storageAdapter.set(STORAGE_KEYS.auth, syncedSession);
    }

    return { session: syncedSession, expired: false };
  }

  async refreshSession(durationMinutes?: number): Promise<AuthSession | null> {
    const { session } = await this.getSession();
    if (!session) return null;
    const renewed = createLocalSessionRecord({
      userId: session.userId,
      email: session.email,
      fullName: session.fullName,
      roleId: session.roleId,
      pharmacyId: session.pharmacyId,
      durationMinutes,
    });
    storageAdapter.set(STORAGE_KEYS.auth, renewed);
    return renewed;
  }

  async setPassword(userId: string, email: string, newPassword: string): Promise<void> {
    const passwordHash = await hashPassword(newPassword);
    const items = this.readCredentials();
    const now = new Date().toISOString();
    const normalizedEmail = email.trim().toLowerCase();
    const idx = items.findIndex((c) => c.userId === userId);
    if (idx === -1) {
      this.writeCredentials([
        ...items,
        { userId, email: normalizedEmail, passwordHash, updatedAt: now },
      ]);
    } else {
      items[idx] = { userId, email: normalizedEmail, passwordHash, updatedAt: now };
      this.writeCredentials(items);
    }
  }

  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ success: boolean; error?: string }> {
    const items = this.readCredentials();
    const idx = items.findIndex((c) => c.userId === userId);
    if (idx === -1) {
      return { success: false, error: 'Account credentials were not found.' };
    }
    const ok = await verifyPassword(currentPassword, items[idx].passwordHash);
    if (!ok) {
      return { success: false, error: 'Current password is incorrect.' };
    }
    if (!newPassword || newPassword.length < 8) {
      return { success: false, error: 'New password must be at least 8 characters long.' };
    }
    items[idx] = {
      ...items[idx],
      passwordHash: await hashPassword(newPassword),
      updatedAt: new Date().toISOString(),
    };
    this.writeCredentials(items);
    return { success: true };
  }

  async syncCredentialEmail(userId: string, email: string): Promise<void> {
    const items = this.readCredentials();
    const idx = items.findIndex((c) => c.userId === userId);
    if (idx === -1) return;
    items[idx] = {
      ...items[idx],
      email: email.trim().toLowerCase(),
      updatedAt: new Date().toISOString(),
    };
    this.writeCredentials(items);
  }
}

export const authProvider: AuthProvider = new LocalAuthProvider();
