import { AuthSession, UserAccount } from '@/lib/types';

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface AuthResult {
  success: boolean;
  session?: AuthSession;
  user?: UserAccount;
  error?: string;
}

/**
 * Interchangeable authentication interface.
 * Replace LocalAuthProvider with SupabaseAuthProvider without rewriting UI components.
 */
export interface AuthProvider {
  readonly kind: 'local_demo' | 'supabase';
  ensureCredentialsSeeded(): Promise<void>;
  login(credentials: LoginCredentials): Promise<AuthResult>;
  logout(): Promise<void>;
  getSession(): Promise<{ session: AuthSession | null; expired: boolean }>;
  refreshSession(durationMinutes?: number): Promise<AuthSession | null>;
  setPassword(userId: string, email: string, newPassword: string): Promise<void>;
  changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ success: boolean; error?: string }>;
  syncCredentialEmail(userId: string, email: string): Promise<void>;
}
