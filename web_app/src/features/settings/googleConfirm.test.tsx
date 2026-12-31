import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { accountServer, type AccountServer } from '../../test/accountServer';
import { makeToken } from '../../test/fixtures';
import { fakeGoogle, makeCredential } from '../../test/google';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { getSession, GOOGLE_KEY, SESSION_KEY, signIn, signOut } from '../auth/session';
import '../auth/google/googleChunk';
import './settingsChunk';

// The dialogs that ask who is there, for a student who logged in with Google. With a password: settings.test.tsx.
const t = i18n.t.bind(i18n);
const ME = 'GET /api/me/';
const LOGIN = 'POST /api/login/';
const GOOGLE = 'POST /api/google-login/';
const EDIT = 'PATCH /api/edit/';
const DELETE = 'DELETE /api/delete/';
const MINUTE = 60_000;

let account: AccountServer;
let calls: string[];
let before: (request: string) => unknown;
let google: ReturnType<typeof fakeGoogle>;
type User = ReturnType<typeof userEvent.setup>;
const input = (name: string) => document.getElementById(`settings-${name}`) as HTMLInputElement;

beforeEach(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'client-1');
  setPreferences({ lang: 'en' });
  google = fakeGoogle(makeCredential('google-1'));
  window.google = { accounts: { id: google } };
  account = accountServer({ user_id: 'user-1', username: 'sara', email: 'sara@gmail.com' }, 'nobody-knows-it');
  account.google = 'google-1';
  calls = [];
  before = () => {};
  server.use(
    ...[ME, LOGIN, GOOGLE, EDIT, DELETE].map((name) => {
      const [method, path] = name.split(' ');
      return http[method.toLowerCase() as 'get']('*' + path, async ({ request }) => {
        calls.push(name);
        await before(name);
        const answer = account.answer(name, method === 'GET' || method === 'DELETE' ? {} : ((await request.json()) as Record<string, unknown>));
        return answer ? HttpResponse.json(answer.body as object, { status: answer.status }) : HttpResponse.error();
      });
    }),
  );
});
afterEach(() => {
  delete window.google;
  vi.unstubAllEnvs();
});

async function open() {
  localStorage.setItem(GOOGLE_KEY, '{"userId":"user-1","sub":"google-1"}'); // as after a reload
  const app = await renderApp('/settings', { token: makeToken() });
  await screen.findByRole('region', { name: t('settings.account') });
  calls.length = 0;
  return { ...app, user: userEvent.setup() };
}

const DIALOGS = [
  {
    name: 'a new email',
    group: 'settings-current',
    sends: EDIT,
    open: async (user: User) => {
      await user.click(document.getElementById('settings-row-email-button')!);
      await user.clear(input('email'));
      await user.type(input('email'), 'new@example.com');
    },
    submit: 'settings.save',
    done: () => expect(account.edits).toEqual([{ email: 'new@example.com' }]),
  },
  {
    name: 'a new password',
    group: 'settings-password-current',
    sends: EDIT,
    open: async (user: User) => {
      await user.click(document.getElementById('settings-row-password-button')!);
      await user.type(input('password-password'), 'secret2');
      await user.type(input('password-confirm'), 'secret2');
    },
    submit: 'settings.password.save',
    done: () => expect(account.password).toBe('secret2'),
  },
  {
    name: 'delete account',
    group: 'settings-delete-current',
    sends: DELETE,
    open: (user: User) => user.click(screen.getByRole('button', { name: t('settings.delete.open') })),
    submit: 'settings.delete.confirm',
    done: () => expect(account.deleted).toBe(true),
  },
] as const;

const dialog = () => within(document.querySelector('dialog')!);
const group = () => dialog().getByRole('group', { name: t('settings.googleConfirm') });
const googleButton = () => dialog().findByRole('button', { name: 'Google' });
const confirmed = () => dialog().findByText(t('auth.google.confirm.done'));
const nothingSent = async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(calls).toEqual([]);
};

describe.each(DIALOGS)('$name', ({ open: openDialog, submit, sends, done, group: id }) => {
  const start = async () => {
    const app = await open();
    await openDialog(app.user);
    return { ...app, press: () => app.user.click(dialog().getByRole('button', { name: t(submit) })) };
  };

  it('Google in place of the password; confirming does nothing yet; then the button does it', async () => {
    const { user, press } = await start();
    expect(document.querySelector('dialog [autocomplete="current-password"]')).toBeNull();
    const token = getSession()!.token;
    await user.click(await googleButton());
    expect(await confirmed()).toHaveAttribute('role', 'status');
    expect(dialog().queryByRole('button', { name: 'Google' })).toBeNull();
    expect(group()).toHaveFocus();
    expect(calls).toEqual([ME, GOOGLE]);
    expect(getSession()!.token).toBe(token);
    const kept = JSON.stringify({ ...localStorage, ...sessionStorage });
    for (const secret of ['not-for-use', google.credential]) expect(kept).not.toContain(secret);
    await press();
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    expect(calls).toEqual([ME, GOOGLE, sends]);
    done();
    expect(account.created).toEqual([]);
  });

  it('without a confirmation: asks for it, and sends nothing', async () => {
    const { press } = await start();
    await googleButton();
    await press();
    expect(await dialog().findByRole('alert')).toHaveTextContent(t('auth.google.confirm.first'));
    expect(document.getElementById(id)).toHaveFocus();
    await nothingSent();
  });

  it('another Google account: says so before any request; the right one still works', async () => {
    const { user, press } = await start();
    google.credential = makeCredential('google-2');
    await user.click(await googleButton());
    expect(await dialog().findByRole('alert')).toHaveTextContent(t('auth.google.confirm.other'));
    await nothingSent();
    await press();
    await nothingSent();
    google.credential = makeCredential('google-1');
    await user.click(await googleButton());
    await confirmed();
    expect(dialog().queryByRole('alert')).toBeNull();
    expect(account.created).toEqual([]);
  });

  it("Google's window is closed: nothing happens, and it can be opened again", async () => {
    const { user } = await start();
    google.credential = null;
    await user.click(await googleButton());
    await nothingSent();
    expect(dialog().queryByRole('alert')).toBeNull();
    google.credential = makeCredential('google-1');
    await user.click(await googleButton());
    await confirmed();
  });

  it('5 minutes later it no longer counts', async () => {
    const { user, press } = await start();
    await googleButton();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    await user.click(await googleButton());
    await confirmed();
    await act(() => vi.advanceTimersByTimeAsync(4.5 * MINUTE));
    expect(dialog().getByText(t('auth.google.confirm.done'))).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(MINUTE));
    expect(dialog().getByRole('alert')).toHaveTextContent(t('auth.google.confirm.expired'));
    vi.useRealTimers();
    await press();
    expect(dialog().getByRole('alert')).toHaveTextContent(t('auth.google.confirm.expired'));
    expect(calls).toEqual([ME, GOOGLE]);
  });

  it('the computer slept, so no timer ran: the button does not do it either', async () => {
    const { user, press } = await start();
    await user.click(await googleButton());
    await confirmed();
    vi.spyOn(Date, 'now').mockReturnValue(new Date().getTime() + 6 * MINUTE);
    await press();
    expect(await dialog().findByRole('alert')).toHaveTextContent(t('auth.google.confirm.expired'));
    expect(calls).toEqual([ME, GOOGLE]);
    vi.restoreAllMocks();
  });

  it('closing the dialog forgets it', async () => {
    const { user } = await start();
    await user.click(await googleButton());
    await confirmed();
    await user.click(dialog().getByRole('button', { name: t('common.cancel') }));
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    await openDialog(user);
    await googleButton();
    expect(dialog().queryByText(t('auth.google.confirm.done'))).toBeNull();
  });

  it('pressed twice: sent once', async () => {
    const { user } = await start();
    await user.click(await googleButton());
    await confirmed();
    const form = document.querySelector('dialog form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    expect(calls.filter((name) => name === sends)).toHaveLength(1);
  });

  it('no client ID: a short message, and no way around it', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    const { press } = await start();
    expect(await dialog().findByText(t('auth.google.notLoaded'))).toBeInTheDocument();
    expect(dialog().getByRole('button', { name: t('common.retry') })).toBeEnabled();
    await press();
    await nothingSent();
  });
});

describe('while it asks', () => {
  const start = async () => {
    const app = await open();
    await DIALOGS[2].open(app.user);
    return app;
  };

  it('says so, and a second credential is not used', async () => {
    let release = () => {};
    before = (name) => name === GOOGLE && new Promise<void>((resolve) => (release = resolve));
    await start();
    const button = await googleButton();
    act(() => {
      button.click();
      button.click();
    });
    expect(await screen.findByText(t('auth.google.confirm.working'))).toBeInTheDocument();
    await waitFor(() => expect(calls).toEqual([ME, GOOGLE]));
    release();
    await confirmed();
  });

  it.each([
    [GOOGLE, 'down', 'errors.serviceUnavailable'],
    [GOOGLE, 'offline', 'errors.network'],
    [ME, 'offline', 'errors.network'],
  ] as const)('%s is %s: says why, and is ready for another try', async (request, trouble, key) => {
    const { user } = await start();
    account.trouble[request] = trouble;
    await user.click(await googleButton());
    expect(await dialog().findByRole('alert')).toHaveTextContent(t(key));
    account.trouble = {};
    await user.click(await googleButton());
    await confirmed();
  });

  it('the server knows the Google account as another student: not confirmed', async () => {
    account.google = 'google-9';
    const { user } = await start();
    await user.click(await googleButton());
    expect(await dialog().findByRole('alert')).toHaveTextContent(t('auth.google.confirm.other'));
    expect(calls).not.toContain(DELETE);
  });

  it('the account was deleted on another device: the session ends, and no new account is made', async () => {
    const { user } = await start();
    account.deleted = true;
    await user.click(await googleButton());
    await waitFor(() => expect(getSession()).toBeNull());
    expect(calls).toEqual([ME]);
  });

  it.each([ME, GOOGLE])('logged out in another tab during %s: nothing more is sent', async (request) => {
    const { user } = await start();
    before = (name) => name === request && signOut();
    await user.click(await googleButton());
    await waitFor(() => expect(getSession()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toEqual(request === ME ? [ME] : [ME, GOOGLE]);
  });
});

it('a new login in another tab: the confirmation was for the old session', async () => {
  const { user } = await open();
  await DIALOGS[2].open(user);
  await user.click(await googleButton());
  await confirmed();
  act(() => void signIn(makeToken({ expInSeconds: 5000 }), 'google-1'));
  await user.click(dialog().getByRole('button', { name: t('settings.delete.confirm') }));
  expect(await dialog().findByRole('alert')).toHaveTextContent(t('auth.google.confirm.expired'));
  expect(account.deleted).toBe(false);
});

it('the answer to the new password is lost, but the new password works: saved', async () => {
  const { user } = await open();
  account.trouble[EDIT] = 'lost';
  await DIALOGS[1].open(user);
  await user.click(await googleButton());
  await confirmed();
  await user.click(dialog().getByRole('button', { name: t('settings.password.save') }));
  await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
  expect(calls).toEqual([ME, GOOGLE, EDIT, ME, LOGIN]);
});

it('deleted: nothing of the Google session stays either', async () => {
  const { user } = await open();
  account.trouble[DELETE] = 'lost';
  await DIALOGS[2].open(user);
  await user.click(await googleButton());
  await confirmed();
  await user.click(dialog().getByRole('button', { name: t('settings.delete.confirm') }));
  expect(await screen.findByText(t('auth.login.deleted'))).toBeInTheDocument();
  expect([localStorage.getItem(SESSION_KEY), localStorage.getItem(GOOGLE_KEY)]).toEqual([null, null]);
});
