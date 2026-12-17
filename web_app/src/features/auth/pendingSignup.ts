// State that links sign-up → verify email → auto-login.
// - Email, username and the resend time live in sessionStorage, so a reload stays on the OTP page.
// - The password lives in memory only (never stored). After a reload it is gone, and the user
//   logs in by hand with the username prefilled.

const KEY = 'moein.pendingSignup';
export const RESEND_COOLDOWN_MS = 30_000; // Account allows a resend 30 s after the last send

export interface PendingSignup {
  email: string;
  username: string;
  /** Epoch ms when "Resend code" becomes available. */
  resendAvailableAt: number;
}

export function getPendingSignup(): PendingSignup | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<PendingSignup> | null;
    if (value && typeof value.email === 'string' && typeof value.username === 'string') {
      return { email: value.email, username: value.username, resendAvailableAt: Number(value.resendAvailableAt) || 0 };
    }
  } catch {
    // ignore broken JSON / blocked storage
  }
  return null;
}

export function savePendingSignup(pending: PendingSignup): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(pending));
  } catch {
    // The flow still works until a reload.
  }
}

export function clearPendingSignup(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  credentials = null;
}

let credentials: { username: string; password: string } | null = null;

export function rememberCredentials(username: string, password: string): void {
  credentials = { username, password };
}

/** Returns the in-memory credentials once and forgets them. */
export function takeCredentials(): { username: string; password: string } | null {
  const value = credentials;
  credentials = null;
  return value;
}
