// Reads the JWT payload for UI decisions only (expiry timer, early role hint).
// The signature is NOT checked here: the gateway and Account service are the authority,
// and GET /api/me/ is the source of truth for the user and role.

export type Role = 'STUDENT' | 'ADMIN' | 'MAIN_ADMIN';

export interface TokenClaims {
  userId: string;
  username: string;
  role: Role;
  /** Expiry, seconds since epoch. */
  exp: number;
  studentId: string | null;
}

const ROLES: ReadonlySet<string> = new Set(['STUDENT', 'ADMIN', 'MAIN_ADMIN']);

function base64UrlDecode(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes); // UTF-8, so Arabic usernames survive
}

/** What the middle part of a JWT says. Throws when it is not one. The signature is not checked. */
export const readPayload = (token: string) => JSON.parse(base64UrlDecode(token.split('.')[1])) as Record<string, unknown>;

/** Returns the claims, or null if the token is malformed or misses a required claim. */
export function decodeToken(token: string): TokenClaims | null {
  if (token.split('.').length !== 3) return null;
  try {
    const { sub, username, role, exp, student_id: studentId } = readPayload(token);
    if (typeof sub !== 'string' || !sub) return null;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
    if (typeof role !== 'string' || !ROLES.has(role)) return null;
    return {
      userId: sub,
      username: typeof username === 'string' ? username : '',
      role: role as Role,
      exp,
      studentId: typeof studentId === 'string' ? studentId : null,
    };
  } catch {
    return null;
  }
}

export function isExpired(claims: TokenClaims, nowMs: number = Date.now()): boolean {
  return claims.exp * 1000 <= nowMs;
}
