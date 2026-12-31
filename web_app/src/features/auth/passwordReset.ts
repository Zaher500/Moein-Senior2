// State of "Forgot password": the email, and when codes were asked for. In sessionStorage, so a reload stays on the
// page. The code and the passwords are never stored.

const KEY = 'moein.passwordReset';

// The server's limits (Account, password_reset_service.py). It ignores what is over them without saying so.
export const RESET_COOLDOWN_MS = 30_000;
export const RESET_WINDOW_MS = 15 * 60_000;
export const RESET_MAX_SENDS = 3;

/** The sends to one email in the current 15 minutes (epoch ms). */
interface Sends {
  first: number;
  last: number;
  count: number;
}

export interface PasswordReset extends Sends {
  email: string;
}

/** By email: going back and entering the same one does not start again. */
interface Stored {
  email: string;
  sends: Record<string, Sends>;
}

function read(): Stored | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Stored | null;
    if (value && typeof value.email === 'string' && value.sends?.[value.email]) return value;
  } catch {
    // ignore broken JSON / blocked storage
  }
  return null;
}

export function getPasswordReset(): PasswordReset | null {
  const stored = read();
  return stored && { email: stored.email, ...stored.sends[stored.email] };
}

/** The server took a request for a code. It counts here only if it counts there. */
export function noteCodeRequest(typed: string): PasswordReset {
  const email = typed.trim().toLowerCase(); // as the server reads it
  const now = Date.now();
  const all = read()?.sends ?? {};
  const old = all[email] as Sends | undefined;
  let sends: Sends = { first: now, last: now, count: 1 };
  if (old && now < nextCodeAt(old)) sends = old;
  else if (old && now < old.first + RESET_WINDOW_MS) sends = { first: old.first, last: now, count: old.count + 1 };
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ email, sends: { ...all, [email]: sends } } satisfies Stored));
  } catch {
    // ignore
  }
  return { email, ...sends };
}

/** When the server sends the next code. */
export function nextCodeAt({ first, last, count }: Sends): number {
  return count >= RESET_MAX_SENDS ? Math.max(first + RESET_WINDOW_MS, last + RESET_COOLDOWN_MS) : last + RESET_COOLDOWN_MS;
}

export function clearPasswordReset(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
