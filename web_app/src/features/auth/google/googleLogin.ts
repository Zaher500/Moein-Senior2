import { request } from '../../../shared/api/client';
import type { ErrorKey } from '../../../shared/api/messages';
import { getMe, type LoginResponse } from '../api';
import { getSession } from '../session';
import { readPayload } from '../session/jwt';

/** Creates the account, or logs in to it. The credential is never logged or stored. */
const googleLogin = (credential: string): Promise<LoginResponse> => request('/api/google-login/', { method: 'POST', json: { id_token: credential }, auth: false });

/** The id of the Google account. Only the server can check that the credential is real. */
function subOf(credential: string): string | undefined {
  try {
    const { sub } = readPayload(credential);
    return typeof sub === 'string' && sub ? sub : undefined;
  } catch {
    return undefined;
  }
}

export const logInWithGoogle = async (credential: string) => ({ ...(await googleLogin(credential)), googleSub: subOf(credential) });

/** What the server's answers mean when the text for the status would mislead (a 401 is not "you've been logged out"). */
export const GOOGLE_STATUS_TEXT: Partial<Record<number, ErrorKey>> = { 400: 'errors.googleFailed', 401: 'errors.googleFailed', 403: 'errors.googleFailed', 409: 'errors.googleFailed' };

const VALID_MS = 5 * 60_000;

/** The student of this session showed that it is them. It counts for a few minutes, and only in this session. */
export interface GoogleProof {
  token: string;
  until: number;
}

export class OtherGoogleAccount extends Error {}

/**
 * The server has no request for this either, so it is a login, and the token that comes back is not used. That login
 * would make a new account for a Google account it does not know. So nothing is sent for another Google account; and
 * first we ask whether this one is still there (a 401 ends the session): it may have been deleted on another device.
 */
export async function confirmWithGoogle(credential: string): Promise<GoogleProof> {
  const session = getSession();
  if (!session?.googleSub || subOf(credential) !== session.googleSub) throw new OtherGoogleAccount();
  await getMe();
  if (getSession()?.token !== session.token) throw new Error('Logged out meanwhile'); // in another tab
  const { user } = await googleLogin(credential);
  if (user.user_id !== session.claims.userId) throw new OtherGoogleAccount();
  return { token: session.token, until: Date.now() + VALID_MS };
}
