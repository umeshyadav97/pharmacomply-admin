import { AuthSession, SystemRoleId } from '@/lib/types';

export const DEFAULT_SESSION_DURATION_MINUTES = 120;

export function isSessionExpired(session: AuthSession | null | undefined): boolean {
  if (!session) return true;
  const expiresAt = Date.parse(session.expiresAt);
  if (Number.isNaN(expiresAt)) return true;
  return Date.now() >= expiresAt;
}

export function getSessionRemainingMinutes(session: AuthSession | null | undefined): number {
  if (!session) return 0;
  const remainingMs = Date.parse(session.expiresAt) - Date.now();
  return Math.max(0, Math.ceil(remainingMs / 60000));
}

export function createLocalSessionRecord(params: {
  userId: string;
  email: string;
  fullName: string;
  roleId: SystemRoleId;
  pharmacyId: string | null;
  durationMinutes?: number;
}): AuthSession {
  const now = new Date();
  const duration = params.durationMinutes ?? DEFAULT_SESSION_DURATION_MINUTES;
  const expires = new Date(now.getTime() + duration * 60 * 1000);
  const randomToken =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `demo_${crypto.randomUUID()}`
      : `demo_${Math.random().toString(36).slice(2)}_${Date.now()}`;

  return {
    userId: params.userId,
    email: params.email,
    fullName: params.fullName,
    roleId: params.roleId,
    pharmacyId: params.pharmacyId,
    issuedAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    token: randomToken,
    provider: 'local_demo',
  };
}
