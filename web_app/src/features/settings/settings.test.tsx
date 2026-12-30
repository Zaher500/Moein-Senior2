import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { accountServer, type AccountServer } from '../../test/accountServer';
import { makeMe, makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { handleUnauthorized, getSession, SESSION_KEY, signIn } from '../auth/session';
import './settingsChunk';

const t = i18n.t.bind(i18n);
const input = (name: string) => document.getElementById(`settings-${name}`) as HTMLInputElement;
const button = (name: string) => screen.getByRole('button', { name });
/** What the row of a thing says now, without its label and button. */
const row = (name: 'username' | 'email' | 'phone') => document.getElementById(`settings-row-${name}-label`)!.nextElementSibling!.textContent;
const rowButton = (name: string) => document.getElementById(`settings-row-${name}-button`)!;
const save = () => button(t('settings.save'));
const dialog = () => within(screen.getByRole('alertdialog'));
const LOGIN = 'POST /api/login/';
const EDIT = 'PATCH /api/edit/';
const DELETE = 'DELETE /api/delete/';
const ME = 'GET /api/me/';

let account: AccountServer;
let calls: string[];
/** Runs before a request is answered. */
let before: (request: string) => unknown;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  account = accountServer({ user_id: 'user-1', username: 'sara', email: 'sara@example.com' }, 'secret1');
  calls = [];
  before = () => {};
  server.use(
    ...[LOGIN, EDIT, DELETE, ME].map((name) => {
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

async function open(path = '/settings') {
  const app = await renderApp(path, { token: makeToken() });
  if (path === '/settings') await screen.findByRole('region', { name: t('settings.account') });
  calls.length = 0;
  return { ...app, user: userEvent.setup() };
}
type User = ReturnType<typeof userEvent.setup>;
async function type(user: User, name: string, text: string) {
  await user.clear(input(name));
  if (text) await user.type(input(name), text);
}
/** Opens the dialog of one row. */
async function edit(user: User, name: 'username' | 'email' | 'phone' | 'password') {
  await user.click(rowButton(name));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
}
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const toast = async (text: string) => expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);

describe('Settings: one row for each thing', () => {
  it('the groups, what each row says, and no "Log out"', async () => {
    account.user.phone = '0933123';
    await open();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([t('settings.account'), t('appearance.title')]);
    expect([row('username'), row('email'), row('phone')]).toEqual(['sara', 'sara@example.com', '0933123']);
    expect(within(screen.getByRole('main')).getAllByRole('button').map((b) => b.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)!.textContent).join(' ') ?? b.textContent)).toEqual([
      'Edit Username',
      'Edit Email',
      'Edit Phone',
      'Change Password',
      t('settings.delete.open'),
    ]);
    for (const name of ['theme', 'language'] as const) expect(screen.getByRole('group', { name: t(`appearance.${name}`) })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryByText(t('auth.logout'))).toBeNull();
  });
});

describe('Settings: username, email, phone', () => {
  it('Save is off until something is different; only that is sent, and the new name shows everywhere', async () => {
    const { user, router } = await open();
    await edit(user, 'username');
    expect(input('username')).toHaveFocus();
    expect(input('email')).toBeNull(); // only that one thing
    expect(save()).toBeDisabled();
    await user.type(input('username'), ' ');
    expect(save()).toBeDisabled(); // a space at the end is no change
    await type(user, 'username', 'sara2');
    await user.click(save());
    await closed();
    await toast(t('settings.saved'));
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(1);
    expect(account.edits).toEqual([{ username: 'sara2' }]);
    expect(calls).toEqual([EDIT]);
    expect(row('username')).toBe('sara2');
    expect(rowButton('username')).toHaveFocus();
    await act(() => router.navigate('/'));
    expect(await screen.findByRole('heading', { name: t('home.welcome', { username: 'sara2' }) })).toBeInTheDocument();
  });

  it('a phone can be added and taken away; Arabic digits count', async () => {
    const { user } = await open();
    expect(row('phone')).toBe(t('settings.noPhone'));
    expect(rowButton('phone')).toHaveTextContent(t('settings.add'));
    await edit(user, 'phone');
    await type(user, 'phone', '٠٩٣٣-١٢٣');
    expect(input('phone')).toHaveValue('0933123');
    await user.click(save());
    await closed();
    expect(row('phone')).toBe('0933123');
    expect(rowButton('phone')).toHaveTextContent(t('settings.edit'));
    await edit(user, 'phone');
    await type(user, 'phone', '');
    await user.click(save());
    await closed();
    expect(account.edits).toEqual([{ phone: '0933123' }, { phone: '' }]);
    expect(row('phone')).toBe(t('settings.noPhone'));
    expect(rowButton('phone')).toHaveFocus();
  });

  it.each([
    ['username', '', 'errors.required'],
    ['email', 'nope', 'errors.emailInvalid'],
  ] as const)('%s has the same rules as sign-up, and gets the focus', async (field, value, error) => {
    const { user } = await open();
    await edit(user, field);
    await type(user, field, value);
    await user.click(save());
    expect(input(field)).toHaveAccessibleDescription(expect.stringContaining(t(error)));
    expect(input(field)).toHaveFocus();
    expect(calls).toEqual([]);
  });

  it.each([
    ['username', 'omar', 'errors.usernameTaken'],
    ['email', 'omar@example.com', 'errors.emailTaken'],
  ] as const)('a %s that someone else has: the error is on that field, and the dialog stays', async (field, value, error) => {
    account.taken = [value];
    const { user } = await open();
    await edit(user, field);
    await type(user, field, value);
    if (field === 'email') await user.type(input('current'), 'secret1');
    await user.click(save());
    await waitFor(() => expect(input(field)).toHaveAccessibleDescription(expect.stringContaining(t(error))));
    expect(input(field)).toHaveFocus();
    expect(input(field)).toHaveValue(value);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(row(field)).not.toBe(value);
  });

  it('a new email needs the current password, and nothing is changed without it', async () => {
    const { user } = await open();
    await edit(user, 'email');
    expect(input('email')).toHaveAccessibleDescription(t('settings.emailHint'));
    await type(user, 'email', 'new@example.com');
    await user.click(save());
    expect(input('current')).toHaveAccessibleDescription(t('errors.required'));
    expect(input('current')).toHaveFocus();
    expect(calls).toEqual([]);

    await user.type(input('current'), 'wrong-one');
    await user.click(save());
    await waitFor(() => expect(input('current')).toHaveAccessibleDescription(t('settings.wrongPassword')));
    expect(calls).toEqual([ME, LOGIN]);
    expect(input('email')).toHaveValue('new@example.com');
    expect(getSession()).not.toBeNull();

    await type(user, 'current', 'secret1');
    await user.click(save());
    await closed();
    expect(account.edits).toEqual([{ email: 'new@example.com' }]);
    expect(row('email')).toBe('new@example.com');
    await edit(user, 'email');
    expect(input('current')).toHaveValue('');
  });

  it('a lost answer: looks whether it was saved. The message of an earlier save is gone when the next one starts', async () => {
    account.trouble[EDIT] = 'lost';
    const { user } = await open();
    await edit(user, 'username');
    await type(user, 'username', 'sara2');
    await user.click(save());
    await closed();
    await toast(t('settings.saved'));

    account.trouble[EDIT] = 'offline';
    await edit(user, 'username');
    await type(user, 'username', 'sara3');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(t('errors.network'));
    expect(document.querySelector('[data-toast]')).toBeNull();
    expect(input('username')).toHaveValue('sara3');
    expect(row('username')).toBe('sara2');
  });

  it('while it saves the dialog cannot be closed', async () => {
    let release = () => {};
    const { user } = await open();
    await edit(user, 'username');
    before = (name) => name === EDIT && new Promise<void>((resolve) => (release = resolve));
    await type(user, 'username', 'sara2');
    await user.click(save());
    await waitFor(() => expect(calls).toContain(EDIT));
    expect(button(t('common.close'))).toBeDisabled();
    expect(button(t('common.cancel'))).toBeDisabled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    release();
    await closed();
  });
});

describe('Settings: password', () => {
  const start = async () => {
    const app = await open();
    await edit(app.user, 'password');
    return app;
  };
  const submit = () => within(screen.getByRole('dialog')).getByRole('button', { name: t('settings.password.save') });
  const fill = async (user: User, current: string, next: string, again = next) => {
    await type(user, 'password-current', current);
    await type(user, 'password-password', next);
    await type(user, 'password-confirm', again);
    await user.click(submit());
  };

  it('checks the current one with the name as it is now, changes it, and keeps nothing of the login', async () => {
    const { user } = await start();
    expect(input('password-current')).toHaveFocus();
    expect(screen.getByText(t('settings.password.others'))).toBeInTheDocument();
    const token = getSession()!.token;
    account.user.username = 'renamed-elsewhere';
    await fill(user, 'secret1', 'secret2');
    await closed();
    await toast(t('settings.password.saved'));
    expect(calls).toEqual([ME, LOGIN, EDIT]);
    expect(account.edits).toEqual([{ password: 'secret2', password_confirm: 'secret2' }]);
    expect(rowButton('password')).toHaveFocus();
    expect(getSession()!.token).toBe(token);
    expect(localStorage.getItem(SESSION_KEY)).toBe(token);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/not-for-use|secret/);
    await edit(user, 'password');
    for (const name of ['current', 'password', 'confirm']) expect(input(`password-${name}`)).toHaveValue('');
  });

  it('a wrong current password: an error on that field, and still logged in', async () => {
    const { user, router } = await start();
    await fill(user, 'wrong-one', 'secret2');
    await waitFor(() => expect(input('password-current')).toHaveAccessibleDescription(t('settings.wrongPassword')));
    expect(input('password-current')).toHaveFocus();
    expect(input('password-password')).toHaveValue('secret2');
    expect(account.edits).toEqual([]);
    expect(getSession()).not.toBeNull();
    expect(router.state.location.pathname).toBe('/settings');
  });

  it.each([[ME, 'down'], [LOGIN, 'down'], [LOGIN, 'offline'], [EDIT, 'down']] as const)('%s is %s: does not say that the password is wrong', async (request, trouble) => {
    const { user } = await start();
    account.trouble[request] = trouble;
    await fill(user, 'secret1', 'secret2');
    expect(await screen.findByRole('alert')).toHaveTextContent(t(trouble === 'down' ? 'errors.serviceUnavailable' : 'errors.network'));
    expect(screen.queryByText(t('settings.wrongPassword'))).toBeNull();
    expect(account.password).toBe('secret1');
  });

  it('a lost answer: the new password works, so it was changed', async () => {
    account.trouble[EDIT] = 'lost';
    const { user } = await start();
    await fill(user, 'secret1', 'secret2');
    await closed();
    await toast(t('settings.password.saved'));
  });

  it('empty, too short, not the same', async () => {
    const { user } = await start();
    expect(submit()).toBeDisabled();
    await type(user, 'password-password', 'secret2');
    await user.click(submit());
    expect(input('password-current')).toHaveFocus();
    await fill(user, 'secret1', '123', '1234');
    expect(input('password-password')).toHaveFocus();
    expect(input('password-password')).toHaveAccessibleDescription(expect.stringContaining(t('errors.tooShort', { min: 6 })));
    expect(input('password-confirm')).toHaveAccessibleDescription(t('errors.passwordsDontMatch'));
    expect(calls).toEqual([]);
  });

  it('tells password managers which field is which', async () => {
    const { user } = await open();
    const kinds = async (name: Parameters<typeof edit>[1]) => {
      await edit(user, name);
      const found = [...document.querySelectorAll('dialog input')].map((field) => `${field.id || 'hidden'}: ${field.getAttribute('autocomplete')}`);
      await user.click(button(t('common.cancel')));
      return found;
    };
    expect(await kinds('username')).toEqual(['settings-username: username']);
    expect(await kinds('phone')).toEqual(['settings-phone: tel-national']);
    expect(await kinds('email')).toEqual(['settings-email: email', 'hidden: username', 'settings-current: current-password']);
    expect(await kinds('password')).toEqual([
      'hidden: username',
      'settings-password-current: current-password',
      'settings-password-password: new-password',
      'settings-password-confirm: new-password',
    ]);
  });
});

describe('Settings: delete account', () => {
  const KEPT = ['moein.quiz.unsaved.user-1.a1', 'moein.quiz.waiting.user-1', 'moein.plan.draft.user-1', 'moein.plan.later.user-1', 'moein.plan.making.user-1'];
  const TAB = ['moein.quiz.choices.user-1', 'moein.quiz.submitted.user-1', 'moein.assistant.user-1'];
  const start = async (password = 'secret1') => {
    const app = await open();
    await app.user.click(button(t('settings.delete.open')));
    if (password) await app.user.type(input('delete-current'), password);
    return app;
  };
  const confirm = (user: User) => user.click(dialog().getByRole('button', { name: t('settings.delete.confirm') }));
  const saysDeleted = async () => {
    expect(await screen.findByText(t('auth.login.deleted'))).toBeInTheDocument();
    expect(screen.queryByText(t('auth.sessionExpired'))).toBeNull();
    expect(screen.queryByText(t('auth.login.subtitle'))).toBeNull(); // no "welcome back"
    expect(getSession()).toBeNull();
  };

  it('asks for the password first; then the account is gone, and all that this browser kept of it', async () => {
    const { user, router } = await start('');
    expect(input('delete-current')).toHaveFocus();
    expect(dialog().getByText(t('settings.delete.text'))).toBeInTheDocument();
    for (const key of KEPT) localStorage.setItem(key, key.includes('unsaved') ? '{"quizId":"q","answers":{"1":"a"}}' : '[]');
    for (const key of TAB) sessionStorage.setItem(key, '[]');
    localStorage.setItem('moein.quiz.waiting.user-2', '[]');
    await confirm(user);
    expect(input('delete-current')).toHaveAccessibleDescription(t('errors.required'));
    await user.type(input('delete-current'), 'secret1');
    await confirm(user);
    await saysDeleted();
    expect(calls).toEqual([ME, LOGIN, DELETE]);
    expect(router.state.location).toMatchObject({ pathname: '/login', search: '' });
    expect(Object.keys(localStorage).filter((key) => key.includes('user-1') || key === SESSION_KEY)).toEqual([]);
    expect(Object.keys(sessionStorage)).toEqual([]);
    expect(localStorage.getItem('moein.quiz.waiting.user-2')).toBe('[]'); // another student's
    expect(localStorage.getItem('moein.prefs')).not.toBeNull();
  });

  it('a wrong password: nothing is deleted', async () => {
    const { user } = await start('wrong-one');
    await confirm(user);
    await waitFor(() => expect(input('delete-current')).toHaveAccessibleDescription(t('settings.wrongPassword')));
    expect(calls).toEqual([ME, LOGIN]);
    expect(getSession()).not.toBeNull();
  });

  it('while it runs it cannot be closed or sent twice', async () => {
    let release = () => {};
    await start();
    before = (name) => name === DELETE && new Promise<void>((resolve) => (release = resolve));
    const form = document.querySelector('dialog form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(calls).toContain(DELETE));
    expect(dialog().getByRole('button', { name: t('common.close') })).toBeDisabled();
    expect(dialog().getByRole('button', { name: t('common.cancel') })).toBeDisabled();
    fireEvent(screen.getByRole('alertdialog'), new Event('cancel', { cancelable: true }));
    fireEvent.submit(form);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    release();
    await saysDeleted();
    expect(calls).toEqual([ME, LOGIN, DELETE]);
  });

  it('another request gets a 401 while it runs: that is the delete, not a lost login', async () => {
    let release = () => {};
    const { user } = await start();
    before = (name) => name === DELETE && new Promise<void>((resolve) => (release = resolve));
    await confirm(user);
    await waitFor(() => expect(calls).toContain(DELETE));
    act(() => handleUnauthorized(getSession()!.token));
    await saysDeleted();
    // Its own answer comes when someone else has logged in here: that is not their account.
    server.use(http.get('*/api/me/', () => HttpResponse.json(makeMe({ user_id: 'user-2', username: 'omar' }))));
    const other = makeToken({ userId: 'user-2', username: 'omar' });
    act(() => void signIn(other));
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(getSession()?.token).toBe(other);
  });

  it('the answer is lost, and the account is gone', async () => {
    const { user } = await start();
    account.trouble[DELETE] = 'lost';
    await confirm(user);
    await saysDeleted();
    expect(calls).toEqual([ME, LOGIN, DELETE, ME]);
  });

  it('the answer is lost, and the account is still there: says so only when the server cannot be at it any more', async () => {
    const { user } = await start();
    account.trouble[DELETE] = 'offline';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    await confirm(user.setup({ advanceTimers: vi.advanceTimersByTime }));
    expect(await screen.findByText(t('settings.delete.deleting'))).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByText(t('settings.delete.deleting'))).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(await screen.findByRole('alert')).toHaveTextContent(t('settings.delete.kept'));
    expect(getSession()).not.toBeNull();
    // From now on a 401 is an ordinary one again.
    act(() => handleUnauthorized(getSession()!.token));
    expect((await screen.findAllByText(t('auth.sessionExpired'))).length).toBeGreaterThan(0);
  });

  it('deleted while we looked', async () => {
    const { user } = await start();
    account.trouble[DELETE] = 'offline';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    await confirm(user.setup({ advanceTimers: vi.advanceTimersByTime }));
    await screen.findByText(t('settings.delete.deleting'));
    account.deleted = true;
    await act(() => vi.advanceTimersByTimeAsync(4000));
    await saysDeleted();
  });

  it('the answer is lost, and we cannot ask: "Try again", also after closing', async () => {
    const { user } = await start();
    before = (name) => {
      if (name === DELETE) account.trouble = { [DELETE]: 'lost', [ME]: 'offline' };
    };
    await confirm(user);
    const again = () => dialog().getByRole('button', { name: t('settings.delete.again') });
    expect(await screen.findByText(t('settings.delete.unknown'))).toBeInTheDocument();
    await waitFor(() => expect(again()).toHaveFocus());
    await user.click(again());
    expect(await screen.findByText(t('settings.delete.unknown'))).toBeInTheDocument();
    await waitFor(() => expect(again()).toBeEnabled());
    await user.click(dialog().getAllByRole('button', { name: t('common.close') })[0]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.click(button(t('settings.delete.open')));
    account.trouble = {};
    await user.click(again());
    await saysDeleted();
    expect(calls.filter((name) => name === DELETE)).toHaveLength(1);
  });

  it('refused: says that it was not deleted', async () => {
    const { user } = await start();
    server.use(http.delete('*/api/delete/', () => HttpResponse.json({ error: 'Student profile not found' }, { status: 404 })));
    await confirm(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('settings.delete.kept'));
  });
});
