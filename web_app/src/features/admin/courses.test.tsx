import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { adminServer, courseId, lectureId, makeAdmin, makeCourse, makeLecture, makeStudent, studentId, WORD, type AdminServer } from '../../test/adminServer';
import { makeToken } from '../../test/fixtures';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import './adminChunk';
import './mainAdminChunk';
import { REFUSED_KEY } from './permissions';

const t = i18n.t.bind(i18n);
const STUDENT = `/admin/students/${studentId(1)}`;
const COURSE = `${STUDENT}/courses/${courseId(1)}`;
const ALL = ['VIEW_STUDENTS', 'VIEW_COURSES', 'CREATE_COURSES', 'EDIT_COURSES', 'DELETE_COURSES'];
const button = (name: string, where: HTMLElement = document.body) => within(where).getByRole('button', { name });
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const said = async (text: string) => expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
const closed = () => waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());

let account: AdminServer;
let logins = 700;
const login = (permissions: string[]) => {
  account.me = makeAdmin((logins += 1), { username: 'hala', role: 'ADMIN', permissions });
};

beforeEach(() => {
  setPreferences({ lang: 'en' });
  account = adminServer(makeAdmin((logins += 1)));
  login(ALL);
  account.students = [makeStudent(1), makeStudent(2)];
  account.courses = [makeCourse(1), makeCourse(2, { course_teacher: null }), makeCourse(3, { student_id: studentId(2) })];
  account.lectures = [makeLecture(1), makeLecture(2, { type: WORD })];
  const reply = async ({ request }: { request: Request }) => {
    const text = await request.text();
    // msw cannot parse a form with a file of jsdom.
    const sent = text.startsWith('{') ? JSON.parse(text) : { lecture_name: text.match(/name="lecture_name"\r\n\r\n([^\r]*)/)?.[1] };
    const answer = account.answer(request.method, new URL(request.url), sent as Record<string, unknown>)!;
    if (answer.file) return new HttpResponse('%PDF-1.7 or not', { headers: { 'Content-Type': answer.file } });
    return HttpResponse.json(answer.body as Record<string, unknown>, { status: answer.status });
  };
  server.use(http.all('*/api/courses/admin/*', reply), http.all('*/api/admin/*', reply), http.get('*/api/me/', reply));
});

async function open(path: string) {
  const app = await renderApp(path, { token: makeToken({ role: account.me.role, username: account.me.username, userId: account.me.user_id }) });
  return { ...app, user: userEvent.setup(), at: () => app.router.state.location.pathname };
}
type User = ReturnType<typeof userEvent.setup>;
const calls = (start: string) => account.calls.filter((call) => call.startsWith(start));
const menu = async (user: User, name: string, item: string) => {
  await user.click(await screen.findByRole('button', { name: t('common.optionsFor', { name }) }));
  await user.click(screen.getByRole('menuitem', { name: item }));
};
const confirmDelete = (user: User) => user.click(button(t('common.delete'), screen.getByRole('alertdialog')));

describe('the courses of a student', () => {
  it('name, teacher and number of lectures, of this student only', async () => {
    await open(STUDENT);
    const first = (await screen.findByRole('link', { name: 'Course 1' })).closest('li')!;
    expect(first).toHaveTextContent('Teacher 1 · 2 lectures');
    expect(screen.getByRole('link', { name: 'Course 2' }).closest('li')).toHaveTextContent('Course 2No lectures');
    expect(screen.queryByText('Course 3')).toBeNull();
  });

  it('none yet', async () => {
    account.courses = [];
    await open(STUDENT);
    await said(t('adminPanel.courses.none'));
  });

  it('they do not load: the details of the student still show, and they can be asked for again', async () => {
    account.coursesDown = true;
    const { user } = await open(STUDENT);
    await said(t('adminPanel.courses.down'));
    expect(screen.getByText('student1@example.com')).toBeInTheDocument();
    account.coursesDown = false;
    await waitFor(() => expect(screen.queryByText('Course 1') ?? button(t('common.retry'))).toBeEnabled());
    if (!screen.queryByText('Course 1')) await user.click(button(t('common.retry')));
    await screen.findByText('Course 1');
  });

  it('add, edit and delete', async () => {
    const { user } = await open(STUDENT);
    await screen.findByText('Course 1');
    await user.click(button(t('courses.add')));
    await user.type(screen.getByRole('textbox', { name: t('courses.form.name') }), 'Networks');
    await user.click(button(t('courses.form.createSubmit')));
    await said(t('courses.form.created', { name: 'Networks' }));
    expect(screen.getByRole('link', { name: 'Networks' })).toBeInTheDocument();
    expect(account.bodies.at(-1)).toEqual({ course_name: 'Networks', course_teacher: '' });

    await menu(user, 'Networks', t('courses.card.edit'));
    await user.type(screen.getByRole('textbox', { name: new RegExp(t('courses.form.teacher')) }), 'Fahad');
    await user.click(button(t('courses.form.editSubmit')));
    await closed();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Networks' }).closest('li')).toHaveTextContent('Fahad'));

    await menu(user, 'Course 1', t('courses.card.delete'));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Course 1');
    expect(screen.getByText(t('adminPanel.courses.deleteCourse'))).toBeInTheDocument();
    await confirmDelete(user);
    await said(t('courses.delete.done', { name: 'Course 1' }));
    expect(screen.queryByRole('link', { name: 'Course 1' })).toBeNull();
    noButton(t('lectures.delete.undo'));
    expect(calls('DELETE')).toEqual([`DELETE /api/courses/admin/${courseId(1)}/`]);
    expect(calls('PATCH')).toHaveLength(1);
  });

  it('503 on a delete: nothing was deleted, it says so, and Retry works', async () => {
    account.ragDown = true;
    const { user } = await open(STUDENT);
    await menu(user, 'Course 1', t('courses.card.delete'));
    await confirmDelete(user);
    await said(t('errors.deleteSearchUnavailable'));
    expect(screen.queryByText(t('courses.delete.done', { name: 'Course 1' }))).toBeNull();
    account.ragDown = false;
    await user.click(button(t('common.retry'), screen.getByRole('alertdialog')));
    await said(t('courses.delete.done', { name: 'Course 1' }));
  });
});

describe('the page of a course', () => {
  it('its lectures; Word files can only be saved', async () => {
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { user, at } = await open(STUDENT);
    await user.click(await screen.findByRole('link', { name: 'Course 1' }));
    await screen.findByRole('heading', { level: 2, name: 'Course 1' });
    await screen.findByText('Lecture 1');
    expect(screen.getAllByText(t('lectures.status.ready'))).toHaveLength(2);
    await user.click(button(t('lectures.openLabel', { name: 'Lecture 2' })));
    await said(t('lecture.file.noPreview'));
    await user.click(button(t('lecture.file.download')));
    expect((save.mock.contexts[0] as HTMLAnchorElement).download).toBe('Lecture 2.docx');
    await menu(user, 'Lecture 1', t('lecture.file.download'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect((save.mock.contexts[1] as HTMLAnchorElement).download).toBe('Lecture 1.pdf');
    expect(calls('GET').filter((call) => call.includes('/file/'))).toEqual([`GET /api/courses/admin/${courseId(1)}/lectures/${lectureId(2)}/file/`, `GET /api/courses/admin/${courseId(1)}/lectures/${lectureId(1)}/file/?download=1`]);
    await user.click(screen.getByRole('link', { name: t('adminPanel.courses.back') }));
    await screen.findByRole('heading', { level: 2, name: 'student1' });
    expect(at()).toBe(STUDENT);
    save.mockRestore();
  });

  it('a lecture that is being processed is asked for alone, until its state is final', async () => {
    account.lectures = [makeLecture(1), makeLecture(2, { summary_status: 'PROCESSING', created_at: new Date().toISOString() })];
    const real = account.answer;
    account.answer = (method, url, body) => {
      if (method === 'GET' && url.pathname.endsWith(`/lectures/${lectureId(2)}/`)) account.lectures[1].summary_status = 'READY';
      return real(method, url, body);
    };
    await open(COURSE);
    await waitFor(() => expect(screen.getAllByText(t('lectures.status.ready'))).toHaveLength(2));
    expect(screen.getByText(t('lectures.announce.ready', { name: 'Lecture 2' }))).toBeInTheDocument();
    expect(calls('GET').filter((call) => /lectures\/f/.test(call))).toEqual([`GET /api/courses/admin/${courseId(1)}/lectures/${lectureId(2)}/`]);
    expect(calls(`GET /api/courses/admin/${courseId(1)}/lectures/`).filter((call) => call.endsWith('lectures/'))).toHaveLength(1);
  });

  const upload = async (user: User, name: string) => {
    await user.click(await screen.findByRole('button', { name: t('lectures.upload.action') }));
    const dialog = screen.getByRole('dialog');
    await user.upload(within(dialog).getByLabelText(t('lectures.upload.file')), new File(['%PDF'], `${name}.pdf`, { type: 'application/pdf' }));
    return { dialog, send: () => user.click(button(t('lectures.upload.submit'), dialog)) };
  };

  it('upload: a name that is used is refused before it is sent; then the new lecture is in the list', async () => {
    const { user } = await open(COURSE);
    await screen.findByText('Lecture 1');
    const { dialog, send } = await upload(user, 'lecture 1');
    await send();
    await said(t('errors.lectureNameTaken'));
    expect(calls('POST')).toEqual([]);
    await user.type(within(dialog).getByRole('textbox', { name: t('lectures.upload.name') }), ' b');
    await send();
    await said(t('lectures.upload.done', { name: 'lecture 1 b' }));
    expect(screen.getByText('lecture 1 b')).toBeInTheDocument();
  });

  it('a file that the gateway refuses: the reason, and nothing is hidden', async () => {
    const { user } = await open(COURSE);
    await screen.findByText('Lecture 1');
    server.use(http.post('*/api/courses/admin/*', () => HttpResponse.json({ error: 'File rejected', reason: 'MALICIOUS_FILE' }, { status: 422 })));
    const { send } = await upload(user, 'week 9');
    await send();
    await said(t('errors.fileUnsafe'));
    expect(localStorage.getItem(REFUSED_KEY)).toBeNull();
  });

  it('rename (also when the server knows the name already) and delete a lecture', async () => {
    const { user } = await open(COURSE);
    await menu(user, 'Lecture 1', t('lectures.rename.action'));
    const name = screen.getByRole('textbox', { name: t('lectures.rename.name') });
    account.lectures[1].lecture_name = 'Week 2'; // meanwhile
    await user.clear(name);
    await user.type(name, 'week 2');
    await user.click(button(t('lectures.rename.submit')));
    await said(t('errors.lectureNameTaken'));
    await user.clear(name);
    await user.type(name, 'Week 1');
    await user.click(button(t('lectures.rename.submit')));
    await said(t('lectures.rename.done', { name: 'Week 1' }));

    account.ragDown = true;
    await menu(user, 'Week 1', t('courses.card.delete'));
    expect(screen.getByText(t('adminPanel.courses.deleteLecture'))).toBeInTheDocument();
    await confirmDelete(user);
    await said(t('errors.deleteSearchUnavailable'));
    account.ragDown = false;
    await user.click(button(t('common.retry'), screen.getByRole('alertdialog')));
    await said(t('lectures.delete.done', { name: 'Week 1' }));
    expect(screen.queryByText('Week 1')).toBeNull();
  });

  it('deleting the course leads back to the student', async () => {
    const { user, at } = await open(COURSE);
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Course 1' }) }));
    await confirmDelete(user);
    await said(t('courses.delete.done', { name: 'Course 1' }));
    await waitFor(() => expect(at()).toBe(STUDENT));
    await screen.findByText('Course 2');
    expect(screen.queryByText('Course 1')).toBeNull();
  });

  it('a course that is not there', async () => {
    await open(`${STUDENT}/courses/${courseId(40)}`);
    await said(t('course.notFound.title'));
  });
});

describe('permissions for courses', () => {
  it('without VIEW_COURSES: asked for once, then the student has no courses section and nothing asks again', async () => {
    login(['VIEW_STUDENTS']);
    const { router } = await open(STUDENT);
    await screen.findByRole('heading', { level: 2, name: 'student1' });
    await waitFor(() => expect(account.refusals).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('heading', { name: t('admin.courses') })).toBeNull());
    expect(screen.getByRole('heading', { level: 2, name: 'student1' })).toBeInTheDocument();
    await act(() => router.navigate(COURSE));
    await said(t('adminPanel.denied'));
    expect(account.refusals).toEqual([`GET /api/courses/admin/students/${studentId(1)}/`]);
  });

  it('an address of a course without VIEW_COURSES: one refusal, not one for the lectures too', async () => {
    login(['VIEW_STUDENTS']);
    await open(COURSE);
    await said(t('adminPanel.denied'));
    expect(account.refusals).toHaveLength(1);
  });

  it('what is refused is said once, closes its dialog and takes its buttons away on both pages', async () => {
    login(['VIEW_STUDENTS', 'VIEW_COURSES']);
    const { user, router } = await open(STUDENT);
    await screen.findByText('Course 1');
    await user.click(button(t('courses.add')));
    await user.type(screen.getByRole('textbox', { name: t('courses.form.name') }), 'Networks');
    await user.click(button(t('courses.form.createSubmit')));
    await said(t('adminPanel.denied'));
    await closed();
    noButton(t('courses.add'));
    await menu(user, 'Course 1', t('courses.card.delete'));
    await confirmDelete(user);
    await closed();

    await act(() => router.navigate(COURSE));
    await screen.findByText('Lecture 1');
    noButton(t('lectures.upload.action'));
    noButton(t('courses.card.deleteLabel', { name: 'Course 1' }));
    await menu(user, 'Lecture 1', t('lectures.rename.action'));
    await user.type(screen.getByRole('textbox', { name: t('lectures.rename.name') }), 'x');
    await user.click(button(t('lectures.rename.submit')));
    await closed();
    noButton(t('courses.card.editLabel', { name: 'Course 1' }));
    await user.click(button(t('common.optionsFor', { name: 'Lecture 1' })));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([t('lecture.file.download')]);
    expect(account.refusals).toEqual([`POST /api/courses/admin/students/${studentId(1)}/`, `DELETE /api/courses/admin/${courseId(1)}/`, `PATCH /api/courses/admin/${courseId(1)}/lectures/${lectureId(1)}/`]);
  });

  it('a refused upload closes its dialog and is not sent again', async () => {
    login(['VIEW_STUDENTS', 'VIEW_COURSES']);
    const { user } = await open(COURSE);
    await screen.findByText('Lecture 1');
    await user.click(button(t('lectures.upload.action')));
    await user.upload(screen.getByLabelText(t('lectures.upload.file')), new File(['%PDF'], 'week 9.pdf', { type: 'application/pdf' }));
    await user.click(button(t('lectures.upload.submit')));
    await said(t('adminPanel.denied'));
    await closed();
    noButton(t('lectures.upload.action'));
    expect(account.refusals).toHaveLength(1);
  });

  it('the old address of the courses leads to the students', async () => {
    const { at } = await open('/admin/courses');
    await screen.findByText('student1');
    expect(at()).toBe('/admin/students');
  });

  it('the form says what else a permission needs', async () => {
    account.me = makeAdmin(1, { role: 'MAIN_ADMIN' });
    account.admins = [makeAdmin(2)];
    const { user } = await open('/admin/admins');
    await user.click(await screen.findByRole('button', { name: t('adminPanel.admins.add') }));
    const press = (code: 'EDIT_COURSES' | 'VIEW_COURSES' | 'VIEW_STUDENTS') => user.click(screen.getByRole('checkbox', { name: t(`adminPanel.permissions.${code}`) }));
    const students = t('adminPanel.permissions.needsView', { view: t('adminPanel.permissions.VIEW_STUDENTS') });
    const courses = t('adminPanel.permissions.needsViewCourses', { view: t('adminPanel.permissions.VIEW_COURSES') });
    await press('EDIT_COURSES');
    expect(screen.getByText(students)).toBeInTheDocument();
    expect(screen.getByText(courses)).toBeInTheDocument();
    await press('VIEW_COURSES');
    expect(screen.queryByText(courses)).toBeNull();
    expect(screen.getByText(students)).toBeInTheDocument();
    await press('VIEW_STUDENTS');
    expect(screen.queryByText(students)).toBeNull();
  });
});
