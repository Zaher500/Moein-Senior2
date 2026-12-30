import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { adminId, adminServer, makeAdmin, makeStudent, studentId, TEMPORARY, type AdminServer } from '../../test/adminServer';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { getSession } from '../auth/session';
import './adminChunk';
import './mainAdminChunk';
import { REFUSED_KEY } from './permissions';

const t = i18n.t.bind(i18n);
const button = (name: string) => screen.getByRole('button', { name });
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const said = async (text: string) => expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
const checked = () => screen.getAllByRole<HTMLInputElement>('checkbox').filter((box) => box.checked).map((box) => box.value);

let account: AdminServer;
type User = ReturnType<typeof userEvent.setup>;

/** Each test is another login: what was refused belongs to one. */
let logins = 900;
function service(role: 'ADMIN' | 'MAIN_ADMIN', more: Parameters<typeof makeAdmin>[1] = {}) {
  account = adminServer(makeAdmin((logins += 1), { username: 'boss', email: 'chief@example.com', role, ...more }));
  account.students = Array.from({ length: 45 }, (_, i) => makeStudent(i + 1));
  account.admins = [makeAdmin(1, { permissions: ['VIEW_STUDENTS', 'VIEW_COURSES'] }), makeAdmin(2, { is_active: false, must_change_password: true })];
}
const token = () => makeToken({ role: account.me.role, username: account.me.username, userId: account.me.user_id });

beforeEach(() => {
  setPreferences({ lang: 'en' });
  service('MAIN_ADMIN');
  const reply = async ({ request }: { request: Request }) => {
    const answer = account.answer(request.method, new URL(request.url), request.method === 'GET' ? {} : ((await request.json()) as Record<string, unknown>));
    if (!answer) return HttpResponse.error();
    const body = answer.body as Record<string, unknown>;
    return HttpResponse.json('token' in body ? { ...body, token: token() } : body, { status: answer.status });
  };
  server.use(http.all('*/api/admin/*', reply), http.get('*/api/me/', reply), http.patch('*/api/edit/', reply), http.post('*/api/login/', reply));
});

async function open(path: string) {
  const app = await renderApp(path, { token: token() });
  return { ...app, user: userEvent.setup(), at: () => app.router.state.location.pathname };
}
const adminCalls = () => account.calls.filter((call) => call.includes('/api/admin/'));

describe('who may open what', () => {
  it('a student goes home, and nothing of the panel is asked for', async () => {
    server.use(http.get('*/api/me/', () => HttpResponse.json({ user: { user_id: 'user-1', username: 'sara', email: 's@x.io', phone: '', role: 'STUDENT', must_change_password: false }, student: { student_id: 's' } })));
    const { router } = await renderApp('/admin/students', { token: makeToken() });
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(adminCalls()).toEqual([]);
  });

  it('an admin has no "Admins" in the menu, is sent away from its page, and it is never asked for', async () => {
    service('ADMIN', { permissions: ['VIEW_STUDENTS'] });
    const { at } = await open('/admin/admins');
    await heading(t('admin.students'));
    expect(at()).toBe('/admin/students');
    expect(screen.queryByRole('link', { name: t('admin.admins') })).toBeNull();
    await screen.findByText('student1');
    expect(adminCalls().every((call) => call.startsWith('GET /api/admin/students/'))).toBe(true);
  });

  it('the main admin sees students, admins and the account', async () => {
    await open('/admin');
    await heading(t('admin.students'));
    expect(screen.getByText('Admin panel')).toBeVisible();
    expect(screen.queryByText(t('app.tagline'))).toBeNull();
    expect(within(screen.getByRole('navigation', { name: t('nav.label') })).getAllByRole('link').map((link) => link.textContent)).toEqual([t('admin.students'), t('admin.admins'), t('admin.courses'), t('admin.logs'), t('admin.account')]);
  });

  it('language and theme are in the header', async () => {
    const { user } = await open('/admin');
    await heading(t('admin.students'));
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: t('adminPanel.toDark') }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'العربية' }));
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'English' }));
  });
});

const fill = async (user: User, form: string, current: string, next: string, again = next) => {
  for (const [name, value] of [['current', current], ['password', next], ['confirm', again]] as const) {
    await user.clear(input(`${form}-${name}`));
    if (value) await user.type(input(`${form}-${name}`), value);
  }
  await user.click(screen.getAllByRole('button', { name: t('settings.password.save') }).at(-1)!);
};

describe('the first login', () => {
  beforeEach(() => service('ADMIN', { must_change_password: true, permissions: ['VIEW_STUDENTS'] }));

  it.each(['/admin', '/admin/students', '/admin/account', '/admin/admins', '/settings'])('%s: only the password page opens', async (path) => {
    const { at } = await open(path);
    await heading(t('admin.password'));
    expect(at()).toBe('/admin/password');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(adminCalls()).toEqual([]);
  });

  it('a changed password ends the session: the login page says so, and the new one opens the panel', async () => {
    const { user, router, at } = await open('/admin');
    await heading(t('admin.password'));
    await fill(user, 'first-password', 'old-Secret-9', 'green-Lamp-42');
    await heading(t('auth.login.title'));
    expect(router.state.location.pathname + router.state.location.search).toBe('/login');
    expect(screen.getByText('Password changed. Log in again.')).toBeInTheDocument();
    expect(i18n.getFixedT('ar')('auth.login.passwordChanged')).toBe('تم تغيير كلمة المرور. سجّل الدخول من جديد.');
    expect(screen.queryByText(t('auth.sessionExpired'))).toBeNull();
    expect(getSession()).toBeNull();
    expect(account.bodies).toEqual([{ current_password: 'old-Secret-9', new_password: 'green-Lamp-42', confirm_password: 'green-Lamp-42' }]);

    account.ended = false; // a new session
    await user.type(input('login-username'), 'boss');
    await user.type(input('login-password'), 'green-Lamp-42');
    await user.click(button(t('auth.login.submit')));
    await heading(t('admin.students'));
    expect(at()).toBe('/admin/students');
  });

  it('a wrong temporary password', async () => {
    const { user } = await open('/admin');
    await heading(t('admin.password'));
    await fill(user, 'first-password', 'not-it', 'green-Lamp-42');
    await said(t('adminPanel.password.wrongTemporary'));
    expect(input('first-password-current')).toHaveFocus();
    expect(getSession()).not.toBeNull();
  });

  it.each([
    ['short', 'aB3-x', 'short', 0],
    ['only numbers', '8301749265', 'numeric', 0],
    ['the same as now', 'old-Secret-9', 'same', 0],
    ['common', 'password123', 'common', 1],
    ['like the username', 'boss-2026-x', 'likeName', 1],
    ['like the email', 'chief-2026-x', 'likeEmail', 1],
  ] as const)('a new password that is %s', async (_what, password, problem, sent) => {
    const { user } = await open('/admin');
    await heading(t('admin.password'));
    await fill(user, 'first-password', 'old-Secret-9', password);
    await said(t(`adminPanel.password.${problem}`));
    expect(input('first-password-password')).toHaveAttribute('aria-invalid', 'true');
    expect(account.bodies).toHaveLength(sent);
  });

  it('several rules at once are all said, and one nobody knows still says something', async () => {
    const { user } = await open('/admin');
    await heading(t('admin.password'));
    server.use(http.post('*/api/admin/change-password/', () => HttpResponse.json({ errors: ['This password is too common.', 'A rule of tomorrow.'] }, { status: 400 })));
    await fill(user, 'first-password', 'old-Secret-9', 'green-Lamp-42');
    await said(`${t('adminPanel.password.common')} ${t('adminPanel.password.other')}`);
    expect(screen.queryByText(/tomorrow/)).toBeNull();
  });

  it('two different new passwords, and empty fields', async () => {
    const { user } = await open('/admin');
    await heading(t('admin.password'));
    await fill(user, 'first-password', 'old-Secret-9', 'green-Lamp-42', 'green-Lamp-43');
    await said(t('errors.passwordsDontMatch'));
    await fill(user, 'first-password', '', '');
    expect(screen.getAllByText(t('errors.required'))).toHaveLength(3);
    expect(account.bodies).toEqual([]);
  });

  it('nothing arrives: it says so, and what was typed stays', async () => {
    const { user } = await open('/admin');
    await heading(t('admin.password'));
    account.down = true;
    await fill(user, 'first-password', 'old-Secret-9', 'green-Lamp-42');
    await said(t('errors.serviceUnavailable'));
    expect(input('first-password-password')).toHaveValue('green-Lamp-42');
  });
});

describe('My account', () => {
  it('has the rows of Settings without deleting; the name is changed as in Settings', async () => {
    const { user } = await open('/admin/account');
    await heading(t('admin.account'));
    expect(screen.queryByText(t('settings.delete.open'))).toBeNull();
    await user.click(document.getElementById('settings-row-username-button')!);
    await user.clear(input('settings-username'));
    await user.type(input('settings-username'), 'chief');
    await user.click(button(t('settings.save')));
    await waitFor(() => expect(document.getElementById('settings-row-username-label')!.nextElementSibling).toHaveTextContent('chief'));
    expect(account.bodies).toEqual([{ username: 'chief' }]);
  });

  it('the password goes to the admins’ own request, and the login page follows', async () => {
    const { user } = await open('/admin/account');
    await heading(t('admin.account'));
    await user.click(document.getElementById('settings-row-password-button')!);
    await fill(user, 'admin-password', 'wrong', 'green-Lamp-42');
    await said(t('settings.wrongPassword'));
    await fill(user, 'admin-password', 'old-Secret-9', 'green-Lamp-42');
    await heading(t('auth.login.title'));
    expect(screen.getByText(t('auth.login.passwordChanged'))).toBeInTheDocument();
    expect(account.calls.filter((call) => call.includes('/api/edit/'))).toEqual([]);
  });
});

describe('admins', () => {
  const row = (name: string) => screen.getByText(name).closest('li')!;
  const choose = async (user: User, name: string, item: string) => {
    await user.click(within(row(name)).getByRole('button', { name: t('common.optionsFor', { name }) }));
    await user.click(screen.getByRole('menuitem', { name: item }));
  };
  const openAdmins = async () => {
    const app = await open('/admin/admins');
    await screen.findByText('admin1');
    return app;
  };
  const add = async (user: User, name = 'nada', email = 'nada@example.com') => {
    await user.click(button(t('adminPanel.admins.add')));
    await user.type(input('new-admin-username'), name);
    await user.type(input('new-admin-email'), email);
  };
  const submit = (user: User) => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('adminPanel.admins.add') }));

  it('the list: name, email, state, permissions, and who still has the temporary password', async () => {
    await openAdmins();
    expect(row('admin1')).toHaveTextContent(`admin1@example.com`);
    expect(row('admin1')).toHaveTextContent(`${t('adminPanel.permissions.VIEW_STUDENTS')}, ${t('adminPanel.permissions.VIEW_COURSES')}`);
    expect(within(row('admin1')).getByText(t('adminPanel.active'))).toBeInTheDocument();
    expect(within(row('admin1')).queryByText(t('adminPanel.admins.temporary'))).toBeNull();
    expect(within(row('admin2')).getByText(t('adminPanel.inactive'))).toBeInTheDocument();
    expect(within(row('admin2')).getByText(t('adminPanel.permissions.none'))).toBeInTheDocument();
    expect(within(row('admin2')).getByText(t('adminPanel.admins.temporary'))).toBeInTheDocument();
  });

  it('a new admin: the temporary password is shown once, can be copied, and is gone after closing', async () => {
    const log = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name));
    const { user, queryClient } = await openAdmins();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await add(user);
    await user.click(screen.getByRole('checkbox', { name: t('adminPanel.permissions.VIEW_STUDENTS') }));
    await user.click(screen.getByRole('checkbox', { name: new RegExp(t('adminPanel.permissions.EDIT_COURSES')) }));
    await submit(user);
    await said(TEMPORARY);
    expect(account.bodies).toEqual([{ username: 'nada', email: 'nada@example.com', permissions: ['VIEW_STUDENTS', 'EDIT_COURSES'] }]);
    expect(screen.getByText(t('adminPanel.temporary.once'))).toBeInTheDocument();
    await user.click(button(t('adminPanel.temporary.copy')));
    expect(write).toHaveBeenCalledWith(TEMPORARY);
    expect(button(t('adminPanel.temporary.copied'))).toBeInTheDocument();

    // ×, Escape and the browser closing the window itself only ask. "Go back" keeps it.
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    for (const close of [() => user.click(within(dialog).getAllByRole('button', { name: t('common.close') })[0]), () => void fireEvent(dialog, new Event('cancel', { cancelable: true })), () => act(() => dialog.close())]) {
      await close();
      await said(t('adminPanel.temporary.sure'));
      expect(dialog).toHaveAttribute('open');
      expect(screen.getByText(TEMPORARY)).toBeInTheDocument();
      await user.click(button(t('adminPanel.temporary.back')));
      expect(screen.queryByText(t('adminPanel.temporary.sure'))).toBeNull();
    }
    // Leaving the site asks too.
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);

    await user.click(within(dialog).getAllByRole('button', { name: t('common.close') })[0]);
    await user.click(button(t('adminPanel.temporary.close')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByText('nada');
    const left = [document.body.innerHTML, JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state)), JSON.stringify(queryClient.getMutationCache().getAll().map((mutation) => mutation.state)), JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), JSON.stringify(log.flatMap((spy) => spy.mock.calls))];
    expect(left.filter((text) => text.includes(TEMPORARY))).toEqual([]);
    log.forEach((spy) => spy.mockRestore());
  });

  it('a name or an email that is used already: said at the field, and nothing is lost', async () => {
    const { user } = await openAdmins();
    await add(user, 'Admin1', 'nada@example.com');
    await submit(user);
    await said(t('errors.usernameTaken'));
    expect(input('new-admin-username')).toHaveFocus();
    await user.clear(input('new-admin-username'));
    await user.type(input('new-admin-username'), 'nada');
    await user.clear(input('new-admin-email'));
    await user.type(input('new-admin-email'), 'STUDENT1@example.com');
    await submit(user);
    await said(t('errors.emailTaken'));
    expect(input('new-admin-username')).toHaveValue('nada');
  });

  it('both at the same moment (the answer names no field)', async () => {
    const { user } = await openAdmins();
    server.use(http.post('*/api/admin/create/', () => HttpResponse.json({ error: 'Username or email already exists' }, { status: 400 })));
    await add(user);
    await submit(user);
    await said(t('adminPanel.taken'));
  });

  it('the answer is lost: it says what to do, and the list is asked for again', async () => {
    const { user } = await openAdmins();
    account.lose = ['POST /api/admin/create/'];
    await add(user);
    await submit(user);
    await said(t('adminPanel.admins.lost'));
    await screen.findByText('nada');
    expect(account.calls.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  });

  it('permissions: the course ones are "Coming soon" but really saved, and the new list replaces the old one', async () => {
    const { user } = await openAdmins();
    await choose(user, 'admin1', t('adminPanel.admins.permissions'));
    expect(checked()).toEqual(['VIEW_STUDENTS', 'VIEW_COURSES']);
    expect(screen.getAllByText(t('adminPanel.permissions.soon'))).toHaveLength(4);
    expect(button(t('settings.save'))).toBeDisabled();
    for (const code of ['VIEW_COURSES', 'DELETE_COURSES', 'DELETE_STUDENTS'] as const) await user.click(screen.getByRole('checkbox', { name: new RegExp(t(`adminPanel.permissions.${code}`)) }));
    await user.click(button(t('settings.save')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(account.bodies).toEqual([{ permissions: ['VIEW_STUDENTS', 'DELETE_STUDENTS', 'DELETE_COURSES'] }]);
    await waitFor(() => expect(row('admin1')).toHaveTextContent('Deactivate students'));
  });

  it('name and email: only what is different is sent, and a new name says what it does', async () => {
    const { user } = await openAdmins();
    await choose(user, 'admin1', t('adminPanel.admins.edit'));
    expect(screen.getByText(t('adminPanel.admins.nameHint'))).toBeInTheDocument();
    await user.clear(input('person-username'));
    await user.type(input('person-username'), 'admin2');
    await user.click(button(t('settings.save')));
    await said(t('errors.usernameTaken'));
    await user.clear(input('person-username'));
    await user.type(input('person-username'), 'mona');
    await user.click(button(t('settings.save')));
    await screen.findByText('mona');
    expect(account.bodies.at(-1)).toEqual({ username: 'mona' });
  });

  it('deactivating asks first; reactivating does not', async () => {
    const { user } = await openAdmins();
    await choose(user, 'admin1', t('adminPanel.deactivate'));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.cancel') }));
    expect(account.bodies).toEqual([]);
    await choose(user, 'admin1', t('adminPanel.deactivate'));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('adminPanel.deactivate') }));
    await waitFor(() => expect(within(row('admin1')).getByText(t('adminPanel.inactive'))).toBeInTheDocument());
    await choose(user, 'admin1', t('adminPanel.reactivate'));
    await waitFor(() => expect(within(row('admin1')).getByText(t('adminPanel.active'))).toBeInTheDocument());
    expect(account.calls.filter((call) => call.startsWith('PATCH'))).toEqual([`PATCH /api/admin/${adminId(1)}/deactivate/`, `PATCH /api/admin/${adminId(1)}/reactivate/`]);
  });

  it('none yet, and the service is down', async () => {
    account.admins = [];
    const { user, unmount } = await open('/admin/admins');
    await said(t('adminPanel.admins.none'));
    unmount();
    account.down = true;
    server.use(http.get('*/api/me/', () => HttpResponse.json({ user: { ...account.me }, student: null })));
    await open('/admin/admins');
    await said(t('errors.serviceUnavailable'));
    account.down = false;
    account.admins = [makeAdmin(1)];
    // It tries again by itself twice; the button is for after that.
    await waitFor(() => expect(screen.queryByText('admin1') ?? button(t('common.retry'))).toBeEnabled());
    if (!screen.queryByText('admin1')) await user.click(button(t('common.retry')));
    await screen.findByText('admin1');
  });
});

describe('students', () => {
  const lists = () => account.calls.filter((call) => call.startsWith('GET /api/admin/students/?'));

  it('pages of 20 by number, never by the address in the answer; Back returns to the page', async () => {
    const { user, router } = await open('/admin/students');
    await screen.findByText('student1');
    expect(screen.getAllByRole('listitem').filter((item) => item.querySelector('a[href*="/students/c"]'))).toHaveLength(20);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(button(t('adminPanel.previous'))).toBeDisabled();
    await user.click(button(t('adminPanel.next')));
    await screen.findByText('student21');
    await user.click(button(t('adminPanel.next')));
    await screen.findByText('student45');
    expect(button(t('adminPanel.next'))).toBeDisabled();
    expect(lists()).toEqual([1, 2, 3].map((page) => `GET /api/admin/students/?page=${page}`));

    await user.click(screen.getByRole('link', { name: 'student45' }));
    await user.click(await screen.findByRole('link', { name: t('adminPanel.student.back') }));
    await screen.findByText('Page 3 of 3');
    expect(router.state.location.search).toBe('?page=3');
  });

  it('the search waits until typing stops, starts at page 1, and says when nothing is found', async () => {
    const { user, router } = await open('/admin/students?page=2');
    await screen.findByText('student21');
    const box = screen.getByRole('textbox', { name: t('adminPanel.students.search') });
    await user.type(box, 'student4');
    expect(lists()).toHaveLength(1);
    await said('Results: 7');
    expect(lists().slice(1)).toEqual(['GET /api/admin/students/?page=1&search=student4']);
    expect(router.state.location.search).toBe('?q=student4');

    await user.type(box, 'zz');
    await said(t('adminPanel.students.noneFound', { search: 'student4zz' }));
    await user.click(button(t('adminPanel.students.clear')));
    await said('Students: 45');
    // The menu's link forgets the search, and the box follows.
    await user.type(box, 'student9');
    await said('Results: 1');
    await user.click(screen.getByRole('link', { name: t('admin.students') }));
    await said('Students: 45');
    expect(box).toHaveValue('');
  });

  it('while a search loads, the list before it keeps its own count', async () => {
    const { user } = await open('/admin/students');
    await said('Students: 45');
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(document.querySelector('main [role=status]')?.textContent ?? ''));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    await user.type(screen.getByRole('textbox', { name: t('adminPanel.students.search') }), 'student4');
    await said('Results: 7');
    watch.disconnect();
    expect(seen).not.toContain('Results: 45');
  });

  it('a page that is not there any more: the first one', async () => {
    const { router } = await open('/admin/students?page=9');
    await screen.findByText('student1');
    expect(router.state.location.search).toBe('');
  });

  it('no students', async () => {
    account.students = [];
    await open('/admin/students');
    await said(t('adminPanel.students.none'));
    expect(screen.queryByRole('navigation', { name: t('adminPanel.pages') })).toBeNull();
  });

  it('the service is down, then back', async () => {
    const { user } = await open('/admin/account');
    await heading(t('admin.account'));
    account.down = true;
    await user.click(screen.getByRole('link', { name: t('admin.students') }));
    await said(t('errors.serviceUnavailable'));
    account.down = false;
    await waitFor(() => expect(screen.queryByText('student1') ?? button(t('common.retry'))).toBeEnabled());
    if (!screen.queryByText('student1')) await user.click(button(t('common.retry')));
    await screen.findByText('student1');
  });

  const openStudent = async (n = 1) => {
    const app = await open(`/admin/students/${studentId(n)}`);
    await screen.findByRole('heading', { level: 2, name: `student${n}` });
    return app;
  };
  const deactivate = async (user: User) => {
    await user.click(button(t('adminPanel.deactivate')));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('adminPanel.deactivate') }));
  };

  it('editing sends only what is different; a name that is used is said at the field', async () => {
    const { user } = await openStudent();
    await user.click(button(t('settings.edit')));
    await user.type(input('person-phone'), '0933');
    await user.clear(input('person-username'));
    await user.type(input('person-username'), 'student2');
    await user.click(button(t('settings.save')));
    await said(t('errors.usernameTaken'));
    await user.clear(input('person-username'));
    await user.type(input('person-username'), 'student1');
    await user.click(button(t('settings.save')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(account.bodies.at(-1)).toEqual({ phone: '0933' });
    expect(screen.getByText('0933')).toBeInTheDocument();
  });

  it('deactivated: it cannot be edited until it is reactivated', async () => {
    const { user } = await openStudent();
    await deactivate(user);
    await said(t('adminPanel.student.inactiveNote'));
    expect(button(t('settings.edit'))).toBeDisabled();
    await user.click(button(t('adminPanel.reactivate')));
    await waitFor(() => expect(button(t('settings.edit'))).toBeEnabled());
  });

  it('409, because someone else deactivated it: said, not sent again, and the page follows', async () => {
    const { user } = await openStudent();
    await user.click(button(t('settings.edit')));
    account.students[0].is_active = false;
    await user.type(input('person-phone'), '0933');
    await user.click(button(t('settings.save')));
    await said(t('adminPanel.inactiveNow'));
    expect(button(t('settings.save'))).toBeDisabled();
    await user.click(button(t('common.cancel')));
    await said(t('adminPanel.student.inactiveNote'));
  });

  it('unknown student', async () => {
    await open(`/admin/students/${studentId(400)}`);
    await said(t('adminPanel.student.notFound'));
  });
});

describe('permissions of an admin', () => {
  it('a refused page is asked for once, and leaves the menu', async () => {
    service('ADMIN');
    const { user, router } = await open('/admin/students');
    await said(t('adminPanel.denied'));
    expect(i18n.getFixedT('ar')('adminPanel.denied')).toBe('ليست لديك صلاحية لهذا.');
    expect(screen.queryByRole('link', { name: t('admin.students') })).toBeNull();
    await user.click(screen.getByRole('link', { name: t('admin.account') }));
    await heading(t('admin.account'));
    await act(() => router.navigate('/admin/students'));
    await said(t('adminPanel.denied'));
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByRole('button', { name: t('common.retry') })).toBeNull();
    expect(account.refusals).toEqual(['GET /api/admin/students/?page=1']);
  });

  it('refused, loaded again: still hidden and not asked for; a new login shows it again', async () => {
    service('ADMIN');
    const first = await open('/admin/students');
    await said(t('adminPanel.denied'));
    const kept = localStorage.getItem(REFUSED_KEY)!;
    expect(kept).toContain('VIEW_STUDENTS');
    expect(getSession()!.token.split('.').filter((part) => kept.includes(part))).toEqual([]);
    first.unmount();

    const again = await renderApp('/admin'); // the same token
    const user = userEvent.setup();
    await heading(t('admin.courses'));
    expect(screen.queryByRole('link', { name: t('admin.students') })).toBeNull();
    await act(() => again.router.navigate('/admin/students'));
    await said(t('adminPanel.denied'));
    expect(account.refusals).toHaveLength(1);

    // The main admin gives the permission; it counts from the next login on.
    account.me.permissions = ['VIEW_STUDENTS'];
    await user.click(button(t('auth.logout')));
    await screen.findByRole('heading', { name: t('auth.login.title') });
    expect(localStorage.getItem(REFUSED_KEY)).toBeNull();
    await user.type(input('login-username'), account.me.username);
    await user.type(input('login-password'), `${account.password}{Enter}`);
    expect(await screen.findByText('student1')).toBeVisible();
    expect(screen.getByRole('link', { name: t('admin.students') })).toBeVisible();
  });

  it('what another login was refused does not count, and what another tab was refused does', async () => {
    service('ADMIN', { permissions: ['VIEW_STUDENTS'] });
    localStorage.setItem(REFUSED_KEY, `${account.me.user_id}.1|VIEW_STUDENTS`);
    await open(`/admin/students/${studentId(1)}`);
    await screen.findByRole('button', { name: t('settings.edit') });
    const { userId, exp } = getSession()!.claims;
    localStorage.setItem(REFUSED_KEY, `${userId}.${exp}|EDIT_STUDENTS`);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: REFUSED_KEY })));
    expect(screen.queryByRole('button', { name: t('settings.edit') })).toBeNull();
    expect(button(t('adminPanel.deactivate'))).toBeVisible();
  });

  it('a refused edit and a refused deactivation are each sent once', async () => {
    service('ADMIN', { permissions: ['VIEW_STUDENTS'] });
    const { user } = await open(`/admin/students/${studentId(1)}`);
    await screen.findByRole('heading', { level: 2, name: 'student1' });
    await user.click(button(t('settings.edit')));
    await user.type(input('person-phone'), '0933');
    await user.click(button(t('settings.save')));
    await said(t('adminPanel.denied'));
    expect(button(t('settings.save'))).toBeDisabled();
    await user.click(button(t('common.cancel')));
    expect(screen.queryByRole('button', { name: t('settings.edit') })).toBeNull();

    await user.click(button(t('adminPanel.deactivate')));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('adminPanel.deactivate') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await said(t('adminPanel.denied'));
    expect(screen.queryByRole('button', { name: t('adminPanel.deactivate') })).toBeNull();
    expect(account.refusals).toEqual([`PATCH /api/admin/students/${studentId(1)}/`, `PATCH /api/admin/students/${studentId(1)}/deactivate/`]);
    expect(account.calls.filter((call) => call.startsWith(`GET /api/admin/students/`))).toHaveLength(1);
  });
});
