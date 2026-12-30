import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { mapBackendMessage } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { deleteAccount, editAccount, getMe, login, type AccountChanges, type AccountUser, type MeResponse } from '../auth/api';
import { expectDeleted, getSession, signOut } from '../auth/session';

export class WrongPassword extends Error {}

/** No answer, or the server failed on the way: it may have done it all the same. */
const isLost = (error: unknown) => isApiError(error) && (error.status === 0 || error.status >= 500);

/** Every page reads the name from here (useMe), so it changes everywhere at once. */
function show(queryClient: QueryClient, user: Partial<AccountUser>) {
  const userId = getSession()?.claims.userId;
  if (userId) queryClient.setQueryData<MeResponse>(queryKeys.auth.me(userId), (me) => me && { ...me, user: { ...me.user, ...user } });
}

async function freshUser(queryClient: QueryClient) {
  const { user } = await getMe();
  show(queryClient, user);
  return user;
}

/**
 * Throws WrongPassword, or what kept us from asking. The server has no request for this, so it is a login, with the
 * name as it is now: it may have been changed on another device. The token that comes back is not used, and not kept.
 */
export async function checkPassword(queryClient: QueryClient, password: string): Promise<void> {
  const { username } = await freshUser(queryClient);
  try {
    await login({ username, password });
  } catch (error) {
    if (!isApiError(error) || error.status !== 401) throw error;
    if (mapBackendMessage(error.formErrors[0])?.key === 'errors.accountDeactivated') throw error;
    throw new WrongPassword();
  }
}

export async function saveProfile(queryClient: QueryClient, changes: Pick<AccountChanges, 'username' | 'email' | 'phone'>): Promise<void> {
  try {
    show(queryClient, (await editAccount(changes)).user);
  } catch (error) {
    const now = isLost(error) && (await freshUser(queryClient).catch(() => null));
    if (!now || Object.entries(changes).some(([field, value]) => (now[field as keyof typeof changes] ?? '') !== value)) throw error;
  }
}

export async function savePassword(queryClient: QueryClient, password: string): Promise<void> {
  try {
    await editAccount({ password, password_confirm: password });
  } catch (error) {
    if (!isLost(error)) throw error;
    await checkPassword(queryClient, password).catch(() => {
      throw error;
    });
  }
}

/** Longer than the server can go on with a delete after its answer was lost (it waits up to 10 s for the courses, twice). */
const DELETE_RUNS_MS = 20_000;
const CHECK_EVERY_MS = 3000;
let sentAt = 0;

/** 'gone': the session is over, and the login page says so. 'kept': not deleted. 'unknown': we could not ask. */
export type DeleteResult = 'gone' | 'kept' | 'unknown';

/** False once this session is over, also when someone else has logged in since. */
function whileLoggedIn() {
  const token = getSession()?.token;
  return () => token !== undefined && getSession()?.token === token;
}

/** Asks for the password first (see checkPassword). `onLost`: the answer did not come, so we look whether it was deleted. */
export async function deleteWithPassword(queryClient: QueryClient, password: string, onLost: () => void): Promise<DeleteResult> {
  const loggedIn = whileLoggedIn();
  await checkPassword(queryClient, password);
  if (!loggedIn()) return 'kept'; // logged out meanwhile, in another tab: nothing was sent
  sentAt = Date.now();
  expectDeleted(true);
  try {
    await deleteAccount();
  } catch (error) {
    if (!loggedIn()) return 'gone'; // a 401, to this request or to another one
    if (isLost(error)) {
      onLost();
      return whetherDeleted();
    }
    expectDeleted(false);
    return 'kept';
  }
  if (loggedIn()) signOut('deleted');
  return 'gone';
}

/** After a lost answer. A 401 ends the session as 'deleted' (session store). */
export async function whetherDeleted(): Promise<DeleteResult> {
  const loggedIn = whileLoggedIn();
  for (;;) {
    try {
      await getMe();
    } catch {
      return loggedIn() ? 'unknown' : 'gone';
    }
    if (Date.now() - sentAt >= DELETE_RUNS_MS) break;
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS)); // it may still be running
  }
  if (loggedIn()) expectDeleted(false);
  return 'kept';
}
