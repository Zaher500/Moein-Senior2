import type { AccountUser, MeResponse } from '../features/auth/api';
import type { Role } from '../features/auth/session';

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** An unsigned test JWT with the same claims the Account service puts in real ones. */
export function makeToken({
  userId = 'user-1',
  username = 'sara',
  role = 'STUDENT',
  expInSeconds = 24 * 3600,
}: { userId?: string; username?: string; role?: Role; expInSeconds?: number } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: userId,
    username,
    role,
    token_version: 1,
    iat: now,
    exp: now + expInSeconds,
    ...(role === 'STUDENT' ? { student_id: `student-of-${userId}` } : {}),
  };
  return `${base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64Url(JSON.stringify(payload))}.test-signature`;
}

export function makeUser(overrides: Partial<AccountUser> = {}): AccountUser {
  return {
    user_id: 'user-1',
    username: 'sara',
    email: 'sara@example.com',
    phone: '',
    role: 'STUDENT',
    must_change_password: false,
    ...overrides,
  };
}

export function makeMe(overrides: Partial<AccountUser> = {}): MeResponse {
  const user = makeUser(overrides);
  return { user, student: user.role === 'STUDENT' ? { student_id: `student-of-${user.user_id}` } : null };
}
