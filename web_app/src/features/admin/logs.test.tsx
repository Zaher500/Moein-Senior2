import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { adminId, adminServer, courseId, lectureId, makeAction, makeAdmin, makeFailedCode, makeStudent, makeUpload, studentId, type AdminServer } from '../../test/adminServer';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import './adminChunk';
import './mainAdminChunk';
import { codeProblemKey, refusalKey, uploadProblemKey } from './reasons';

const t = i18n.t.bind(i18n);
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const said = async (text: string | RegExp) => expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
const plain = (text: string | null) => (text ?? '').replace(/[\u2068\u2069]/g, '');
const rows = () => within(screen.getByRole('main')).queryAllByRole('listitem').map((row) => plain(row.textContent));
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-/;

let account: AdminServer;
/** How many names are asked for at this moment, and the most there were. */
let now = 0;
let most = 0;
let hold: Promise<void> | null = null;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  account = adminServer(makeAdmin(99, { username: 'boss', role: 'MAIN_ADMIN' }));
  account.students = Array.from({ length: 12 }, (_, i) => makeStudent(i + 1));
  now = most = 0;
  hold = null;
  const reply = async ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    const name = /students\/c/.test(url.pathname);
    if (name) most = Math.max(most, (now += 1));
    if (name && hold) await hold;
    const answer = account.answer(request.method, url)!;
    if (name) now -= 1;
    return HttpResponse.json(answer.body as Record<string, unknown>, { status: answer.status });
  };
  server.use(http.get('*/api/courses/admin/*', reply), http.all('*/api/admin/*', reply), http.get('*/api/me/', reply), http.get('*/api/notifications/failed-otps/', reply));
});

async function open(path: string) {
  const app = await renderApp(path, { token: makeToken({ role: account.me.role, username: account.me.username, userId: account.me.user_id }) });
  return { ...app, user: userEvent.setup(), search: () => app.router.state.location.search };
}
const calls = (part: string) => account.calls.filter((call) => call.includes(part));
const names = () => calls('/api/admin/students/c');

describe('who sees the logs', () => {
  it('an admin who is not the main one: not in the menu, sent away, and never asked for', async () => {
    account.me.role = 'ADMIN';
    account.me.permissions = ['VIEW_STUDENTS', 'VIEW_COURSES'];
    const { router, user } = await open('/admin/logs?tab=codes');
    await heading(t('admin.students'));
    expect(screen.queryByRole('link', { name: t('admin.logs') })).toBeNull();
    await user.click(await screen.findByRole('link', { name: 'student1' }));
    await screen.findByRole('heading', { level: 2, name: 'student1' });
    expect(screen.queryByText(t('adminPanel.student.uploads'))).toBeNull();
    await act(() => router.navigate('/admin/logs'));
    await heading(t('admin.students'));
    expect(calls('logs/')).toEqual([]);
    expect(calls('failed-otps')).toEqual([]);
    expect(account.refusals).toEqual([]);
  });
});

describe('admin actions', () => {
  it('a sentence for each, and what changed in our own words', async () => {
    account.actions = [
      makeAction(0, { action: 'UPDATE_ADMIN_PERMISSIONS', actor_username: 'boss', target_type: 'ADMIN', target_id: adminId(2), target_username: 'sami', changes: { permissions: { before: ['VIEW_STUDENTS'], after: ['EDIT_COURSES', 'NEW_CODE', 'VIEW_STUDENTS'] } } }),
      makeAction(1, { actor_username: 'hala', target_username: 'sara', changes: { phone: { before: null, after: '0933' }, is_active: { before: true, after: false }, secret_field: { before: 1, after: 2 } } }),
      makeAction(2, { action: 'CREATE_ADMIN', actor_username: 'boss', target_type: 'ADMIN', target_username: 'sami', changes: { username: { before: null, after: 'sami' }, role: { before: null, after: 'ADMIN' }, must_change_password: { before: null, after: true } } }),
      makeAction(3, { action: 'EDIT_STUDENT', status: 'FAILED', actor_username: 'sami', target_username: null, reason: 'Insufficient permissions' }),
      makeAction(4, { action: 'SOMETHING_NEW', status: 'FAILED', actor_username: 'sami', target_type: 'ADMIN', target_username: null, reason: 'SQL error 500 at row 3' }),
      makeAction(5, { action: 'SOMETHING_NEW', actor_username: 'sami', target_type: 'ADMIN' }),
    ];
    const { user } = await open('/admin/logs');
    await said('Entries: 6');
    const list = rows();
    expect(list[0]).toContain('boss changed the permissions of the admin sami.');
    expect(list[0]).toContain('Before: View studentsAfter: View students, Edit courses, …');
    expect(list[0]).toContain('30 December 2026, ');
    expect(list[1]).toContain('hala edited the student sara.');
    expect(list[1]).toContain('PhoneBefore: NoneAfter: 0933StatusBefore: ActiveAfter: Inactive');
    expect(list[2]).toContain('UsernamesamiAccount typeAdminMust change passwordYes');
    expect(list[3]).toContain("sami tried to edit a student.RefusedThey don't have permission for this.");
    expect(list[4]).toContain('sami tried to do something.RefusedThis was not allowed.');
    expect(list[5]).toContain('sami did something.');
    expect(list.join()).not.toMatch(ID);
    expect(list.join()).not.toMatch(/FAILED|SUCCESS|SQL|500|secret|NEW_CODE/);

    const details = screen.getAllByRole('button', { name: t('adminLogs.details') });
    expect(details).toHaveLength(3);
    expect(details[1]).toHaveAttribute('aria-expanded', 'false');
    await user.click(details[1]);
    expect(details[1]).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('link', { name: t('adminLogs.openStudent') })[0]).toHaveAttribute('href', `/admin/students/${studentId(1)}`);
  });

  it('courses and lectures: their name is in what changed, never an id, and the student is one press away', async () => {
    const entry = (n: number, action: string, changes: Record<string, [unknown, unknown]>, more = {}) =>
      makeAction(n, { action, actor_username: 'hala', target_type: action.split('_')[1], target_id: courseId(1), target_username: null, changes: Object.fromEntries(Object.entries(changes).map(([field, [before, after]]) => [field, { before, after }])), ...more });
    const ids = { student_id: studentId(3), course_id: courseId(1) };
    const added = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([field, value]) => [field, [null, value] as [unknown, unknown]]));
    const removed = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([field, value]) => [field, [value, null] as [unknown, unknown]]));
    account.actions = [
      entry(0, 'CREATE_COURSE', added({ ...ids, course_name: 'Security', course_teacher: 'Fahad' })),
      entry(1, 'EDIT_COURSE', { course_name: ['Security', 'Networks'] }),
      entry(2, 'EDIT_COURSE', { course_teacher: ['Fahad', ''] }),
      entry(3, 'DELETE_COURSE', removed({ ...ids, course_name: 'Networks', course_teacher: 'Fahad' })),
      entry(4, 'CREATE_LECTURE', added({ ...ids, lecture_id: lectureId(1), lecture_name: 'Week 1' })),
      entry(5, 'EDIT_LECTURE', { lecture_name: ['Week 1', 'Week 2'] }),
      entry(6, 'DELETE_LECTURE', removed({ ...ids, lecture_id: lectureId(1), lecture_name: 'Week 2' })),
      entry(7, 'VIEW_LECTURE_FILE', {}, { status: 'FAILED', reason: 'Insufficient permissions' }),
      entry(8, 'LIST_STUDENT_COURSES', {}, { status: 'FAILED', reason: 'Insufficient permissions', target_type: 'STUDENT', target_id: studentId(3) }),
    ];
    const { user } = await open('/admin/logs');
    await said('Entries: 9');
    const list = rows();
    expect(list[0]).toContain('hala added the course Security.');
    expect(list[0]).toContain('Course nameSecurityTeacherFahad');
    expect(list[1]).toContain('hala edited the course Networks.');
    expect(list[1]).toContain('Course nameBefore: SecurityAfter: Networks');
    expect(list[2]).toContain('hala edited a course.');
    expect(list[2]).toContain('TeacherBefore: FahadAfter: None');
    expect(list[3]).toContain('hala deleted the course Networks.');
    expect(list[3]).toContain('Course nameNetworksTeacherFahad');
    expect(list[4]).toContain('hala uploaded the lecture Week 1.');
    expect(list[5]).toContain('hala renamed the lecture Week 2.');
    expect(list[6]).toContain('hala deleted the lecture Week 2.');
    expect(list[7]).toContain("hala tried to view a lecture's file.");
    expect(list[8]).toContain("hala tried to view a student's courses.");
    expect(list.join()).not.toMatch(ID);
    // The new and the deleted ones name their student in what changed; a refused list has it as its target.
    expect(list.map((text) => text.includes(t('adminLogs.openStudent')))).toEqual([true, false, false, true, true, false, true, false, true]);
    expect(screen.getAllByRole('link', { name: t('adminLogs.openStudent') })[0]).toHaveAttribute('href', `/admin/students/${studentId(3)}`);
    await user.selectOptions(screen.getByLabelText(t('adminLogs.action')), 'EDIT_COURSE');
    await said('Entries: 2');
  });

  it('choices and page are in the address; a choice starts at the first page', async () => {
    account.actions = Array.from({ length: 45 }, (_, n) => makeAction(n, n % 2 ? {} : { action: 'LIST_STUDENTS', status: 'FAILED', target_id: null }));
    const { user, search } = await open('/admin/logs?page=2&action=nonsense');
    await said('Page 2 of 3');
    await user.selectOptions(screen.getByLabelText(t('adminLogs.action')), 'LIST_STUDENTS');
    await said('Entries: 23');
    expect(search()).toBe('?action=LIST_STUDENTS');
    await user.click(screen.getByRole('button', { name: t('adminPanel.next') }));
    await said('Page 2 of 2');
    expect(search()).toBe('?action=LIST_STUDENTS&page=2');
    await user.selectOptions(screen.getByLabelText(t('adminLogs.result')), 'SUCCESS');
    await said(t('adminLogs.noneFound'));
    await user.selectOptions(screen.getByLabelText(t('adminLogs.action')), '');
    await said('Entries: 22');
    expect(search()).toBe('?status=SUCCESS');
    expect(calls('audit-logs/').map((call) => call.split('?')[1])).toEqual(['page=2', 'page=1&action=LIST_STUDENTS', 'page=2&action=LIST_STUDENTS', 'page=1&action=LIST_STUDENTS&status=SUCCESS', 'page=1&status=SUCCESS']);
  });

  it('nothing for a choice, then all again: it never says that there is nothing yet', async () => {
    account.actions = [makeAction(0)];
    const { user } = await open('/admin/logs?status=FAILED');
    await said(t('adminLogs.noneFound'));
    const seen: (string | null | undefined)[] = [];
    const watch = new MutationObserver(() => seen.push(document.querySelector('main [role=status]')?.textContent));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    await user.selectOptions(screen.getByLabelText(t('adminLogs.result')), '');
    await said('Entries: 1');
    watch.disconnect();
    expect(seen).not.toContain(t('adminLogs.none'));
  });

  it('a page that is not there any more keeps the choice; nothing yet', async () => {
    account.actions = [makeAction(0)];
    const { search, user } = await open('/admin/logs?status=SUCCESS&page=7');
    await said('Entries: 1');
    expect(search()).toBe('?status=SUCCESS');
    account.actions = [];
    await user.selectOptions(screen.getByLabelText(t('adminLogs.result')), '');
    await said(t('adminLogs.none'));
  });
});

describe('student uploads', () => {
  it('the entries show at once; each name is asked for once, a few at a time', async () => {
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    account.uploads = Array.from({ length: 30 }, (_, n) => makeUpload(n, { student_id: studentId((n % 10) + 1), files: [{ name: `file${n}.pdf`, size: 2_516_582, content_type: '' }] }));
    const { user } = await open('/admin/logs?tab=uploads');
    await said('file0.pdf');
    expect(rows()).toHaveLength(20);
    expect(screen.queryByText('student1')).toBeNull();
    await waitFor(() => expect(now).toBe(4));
    release();
    await said('student10');
    expect(most).toBe(4);
    expect(names()).toHaveLength(10);
    expect(rows()[0]).toContain('file0.pdf 2.4 MBUploadedStudent:student1Courses30 December 2026');

    await user.click(screen.getByRole('button', { name: t('adminPanel.next') }));
    await said('file29.pdf');
    await user.click(screen.getByRole('tab', { name: t('adminLogs.tabs.actions') }));
    await user.click(screen.getByRole('tab', { name: t('adminLogs.tabs.uploads') }));
    await said('student1');
    expect(names()).toHaveLength(10);
  });

  it('a deleted account, a name that does not load, a refused file; never an id or a code', async () => {
    account.uploads = [
      makeUpload(0, { student_id: studentId(400) }),
      makeUpload(1, { student_id: studentId(2), files: [], status: 'FAILED', status_code: 415, reason: 'INVALID_FILE_TYPE' }),
      makeUpload(2, { student_id: studentId(3), service: 'NEW', status: 'FAILED', status_code: 502, reason: 'SERVICE_ERROR' }),
    ];
    server.use(http.get(`*/api/admin/students/${studentId(3)}/`, () => HttpResponse.json({ error: 'x' }, { status: 503 })));
    await open('/admin/logs?tab=uploads');
    await said(t('adminLogs.uploads.gone'));
    await said(t('adminLogs.uploads.noName'));
    await said('student2');
    const list = rows();
    expect(list[1]).toContain(`${t('adminLogs.uploads.noFile')}Not uploadedThis type of file is not accepted.`);
    expect(list[2]).toContain("The file couldn't be uploaded.");
    expect(list[2]).toContain('Somewhere else');
    expect(list.join()).not.toMatch(ID);
    expect(list.join()).not.toMatch(/415|502|SERVICE|FAILED/);
  });

  it('from the page of a student: only theirs, and back to all', async () => {
    account.uploads = [makeUpload(0), makeUpload(1, { student_id: studentId(2) })];
    const { user, search } = await open(`/admin/students/${studentId(2)}`);
    await user.click(await screen.findByRole('link', { name: t('adminPanel.student.uploadsLink') }));
    expect(plain((await screen.findByRole('heading', { level: 2 })).textContent)).toBe('Files of student2');
    await said('Entries: 1');
    expect(names()).toHaveLength(1); // the page of the student knew the name
    await user.click(screen.getByRole('link', { name: t('adminLogs.uploads.everyone') }));
    await said('Entries: 2');
    expect(search()).toBe('?tab=uploads');
  });
});

describe('failed codes', () => {
  it('the last 50, and it says so; the choice works on these and asks for nothing', async () => {
    account.codes = Array.from({ length: 60 }, (_, n) => makeFailedCode(n, { purpose: n < 2 ? 'PASSWORD_RESET' : 'REGISTRATION', failure_reason: n ? 'SMTP_RECIPIENT_REFUSED' : 'Traceback (most recent call last)' }));
    const { user, search } = await open('/admin/logs?tab=codes');
    await said(t('adminLogs.codes.last'));
    expect(rows()).toHaveLength(50);
    expect(rows()[0]).toContain("person0@example.comThe message couldn't be sent.Password reset");
    await user.selectOptions(screen.getByLabelText(t('adminLogs.codes.purpose')), 'PASSWORD_RESET');
    expect(rows()).toHaveLength(2);
    expect(search()).toBe('?tab=codes&purpose=PASSWORD_RESET');
    expect(calls('failed-otps')).toEqual(['GET /api/notifications/failed-otps/']);
  });

  it('it is down alone: its tab says so, the others work, and it comes back', async () => {
    account.codesDown = true;
    account.actions = [makeAction(0)];
    account.codes = [];
    const { user } = await open('/admin/logs?tab=codes');
    await said(t('adminLogs.codes.down'));
    await user.click(screen.getByRole('tab', { name: t('adminLogs.tabs.actions') }));
    await said('Entries: 1');
    expect(screen.queryByText(t('adminLogs.codes.down'))).toBeNull();
    account.codesDown = false;
    await user.click(screen.getByRole('tab', { name: t('adminLogs.tabs.codes') }));
    await said(t('adminLogs.codes.none'));
  });
});

it('reasons: the known ones have their own text, the rest one general text', () => {
  for (const reason of ['SMTP_RECIPIENT_REFUSED', 'EMAIL_SEND_TIMEOUT', 'SMTP_AUTHENTICATION_FAILED', 'SMTP_CONNECTION_FAILED']) expect(codeProblemKey(reason)).not.toBe('adminLogs.codes.other');
  for (const reason of ['MALICIOUS_FILE', 'SUSPICIOUS_FILE', 'ANTIVIRUS_TIMEOUT', 'ANTIVIRUS_UNAVAILABLE', 'INVALID_FILE_TYPE', 'FILE_TOO_LARGE', 'EMPTY_FILE', 'INVALID_MULTIPART', 'FILE_REQUIRED', 'INVALID_FILE_FIELD']) expect(uploadProblemKey(reason)).not.toBe('adminLogs.problems.other');
  for (const reason of ['Insufficient permissions', 'Main Admin access required', 'Admin access required']) expect(refusalKey(reason)).not.toBe('adminLogs.reasons.other');
  for (const reason of ['', 'toString', 'UPLOAD_REJECTED', 'EMAIL_SEND_FAILED']) expect([codeProblemKey(reason), uploadProblemKey(reason), refusalKey(reason)]).toEqual(['adminLogs.codes.other', 'adminLogs.problems.other', 'adminLogs.reasons.other']);
});
