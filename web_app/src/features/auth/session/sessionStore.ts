import { useSyncExternalStore } from 'react';
import { decodeToken, isExpired, type TokenClaims } from './jwt';

// The login session: one JWT in localStorage (24 h, no refresh endpoint, no logout endpoint).
// Ends on: expiry (timer + re-check on focus/visibility, since timers drift while a laptop
// sleeps), a 401 on an authenticated request, manual logout, logout in another tab, a deleted account, or a new
// password of an admin (the server then ends every session of theirs).

export const SESSION_KEY = 'moein.session';
/** For a session that began with Google: whose it is, and the id of their Google account ("sub"). Never the credential. */
export const GOOGLE_KEY = 'moein.google';

export interface Session {
  token: string;
  claims: TokenClaims;
  /** The Google account this session began with. Null: with a password. */
  googleSub: string | null;
}

export type EndReason = 'expired' | 'unauthorized' | 'manual' | 'otherTab' | 'deleted' | 'passwordChanged';

let session: Session | null = null;
let lastEndReason: EndReason | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
let deleting = false;
const listeners = new Set<() => void>();
const endListeners = new Set<(reason: EndReason, userId: string) => void>();

function readGoogleSub(userId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(GOOGLE_KEY)!) as { userId?: unknown; sub?: unknown } | null;
    return saved?.userId === userId && typeof saved.sub === 'string' ? saved.sub : null;
  } catch {
    return null;
  }
}

function toSession(token: string | null): Session | null {
  if (!token) return null;
  const claims = decodeToken(token);
  if (!claims || isExpired(claims)) return null;
  return { token, claims, googleSub: readGoogleSub(claims.userId) };
}

function readStored(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function writeStored(token: string | null, google: { userId: string; sub: string } | null = null): void {
  try {
    // Before the token: other tabs read both when the token changes.
    if (google) localStorage.setItem(GOOGLE_KEY, JSON.stringify(google));
    else localStorage.removeItem(GOOGLE_KEY);
    if (token) localStorage.setItem(SESSION_KEY, token);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage blocked: the session still works for this tab.
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function scheduleExpiry(): void {
  clearTimeout(expiryTimer);
  if (!session) return;
  const ms = session.claims.exp * 1000 - Date.now();
  expiryTimer = setTimeout(checkExpiry, Math.max(0, ms));
}

function end(reason: EndReason, { clearStorage }: { clearStorage: boolean }): void {
  if (!session) return; // already ended: this is what makes parallel 401s produce one logout
  const { userId } = session.claims;
  session = null;
  deleting = false;
  lastEndReason = reason;
  clearTimeout(expiryTimer);
  if (clearStorage) writeStored(null);
  emit();
  for (const listener of endListeners) listener(reason, userId);
}

/** Load the stored token at startup (drops it if expired or malformed). */
export function loadSession(): void {
  const stored = readStored();
  session = toSession(stored);
  if (stored && !session) writeStored(null);
  scheduleExpiry();
}

export function getSession(): Session | null {
  return session;
}

export function getLastEndReason(): EndReason | null {
  return lastEndReason;
}

/** Store a token from the server. `googleSub`: the login was with this Google account. Throws if the token is unusable. */
export function signIn(token: string, googleSub: string | null = null): Session {
  const read = toSession(token);
  if (!read) throw new Error('Received an invalid or expired token');
  const next = { ...read, googleSub };
  session = next;
  lastEndReason = null;
  writeStored(token, googleSub ? { userId: next.claims.userId, sub: googleSub } : null);
  scheduleExpiry();
  emit();
  return next;
}

export function signOut(reason: EndReason = 'manual'): void {
  end(reason, { clearStorage: true });
}

/** The student asked to delete the account: from now on a 401, to any request, means that it is gone. */
export function expectDeleted(expected: boolean): void {
  deleting = expected && session !== null;
}

/** Called by the API client when a request carrying `token` got a 401. */
export function handleUnauthorized(token: string): void {
  if (session?.token === token) signOut(deleting ? 'deleted' : 'unauthorized');
}

export function checkExpiry(): void {
  if (session && isExpired(session.claims)) signOut('expired');
  else scheduleExpiry();
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Fires once per ended session, with the reason and whose it was. */
export function subscribeSessionEnded(listener: (reason: EndReason, userId: string) => void): () => void {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
}

export function useSession(): Session | null {
  return useSyncExternalStore(subscribeSession, getSession);
}

/** Expiry re-checks and cross-tab sync. Returns a cleanup function. */
export function startSessionSync(): () => void {
  const onVisible = () => {
    if (document.visibilityState === 'visible') checkExpiry();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SESSION_KEY && event.key !== null) return; // null = storage.clear()
    const next = toSession(readStored());
    if (!next) {
      end('otherTab', { clearStorage: false });
    } else if (next.token !== session?.token) {
      session = next; // logged in (maybe as someone else) in another tab
      lastEndReason = null;
      scheduleExpiry();
      emit();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', checkExpiry);
  window.addEventListener('storage', onStorage);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', checkExpiry);
    window.removeEventListener('storage', onStorage);
  };
}

/** Test helper. */
export function resetSessionForTests(): void {
  clearTimeout(expiryTimer);
  session = null;
  lastEndReason = null;
  listeners.clear();
  endListeners.clear();
}
