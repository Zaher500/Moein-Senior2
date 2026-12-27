import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { signOut } from '../auth/session';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecture, seedCourses, seedLectures, setStoredStatus, storedCourses, storedLectures } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import type { CourseLecture } from './api';
import { MAX_LECTURE_FILE_BYTES } from './limits';
import './coursesChunk'; // loaded before the tests' clock starts (renderApp.tsx)

const t = i18n.t.bind(i18n);
const RAG_DOWN = { error: 'Could not remove lecture content from search. Try again.' };

beforeEach(() => setPreferences({ lang: 'en' }));

function seed(lectures: Array<Partial<CourseLecture>> = []) {
  const course = makeCourse({ course_name: 'Databases', course_teacher: 'Dr. Khaled' });
  seedCourses([course]);
  const list = lectures.map((overrides) => makeLecture(course, overrides));
  seedLectures(list);
  return { course, lectures: list };
}

async function openCourse(courseId: string) {
  const app = await renderApp(`/courses/${courseId}`, { token: makeToken() });
  return app;
}

const rowOf = (name: string) => screen.getByRole('link', { name }).closest('li') as HTMLElement;

/** Opens the "⋯" menu of a lecture (or course) and picks an item. */
async function fromMenu(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(await screen.findByRole('button', { name: t('common.optionsFor', { name }) }));
  await user.click(screen.getByRole('menuitem', { name: item }));
}
const DELETE = () => t('courses.card.delete');
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** Lecture DELETEs seen by the server (they also go to the in-memory service). */
function watchLectureDeletes() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    const match = request.method === 'DELETE' && request.url.match(/lectures\/([^/]+)\/delete\/$/);
    if (match) seen.push(match[1]);
  });
  return seen;
}

describe('Course page: states', () => {
  it('shows the course, its teacher, the lecture count and the lectures with their status', async () => {
    const { course } = seed([
      { lecture_name: 'Indexing', summary_status: 'READY', created_at: '2026-12-02T09:00:00Z' },
      { lecture_name: 'Transactions', summary_status: 'FAILED', created_at: '2026-12-03T09:00:00Z' },
      { lecture_name: 'Old upload', summary_status: 'PENDING', created_at: '2026-12-04T09:00:00Z' },
      { lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(1) },
    ]);
    await openCourse(course.course_id);

    expect(await screen.findByRole('heading', { level: 2, name: 'Databases' })).toBeInTheDocument();
    expect(screen.getByText('Dr. Khaled')).toBeInTheDocument();
    expect(screen.getByText('4 lectures')).toBeInTheDocument();
    const rows = within(screen.getByRole('region', { name: t('lectures.title') })).getAllByRole('listitem');
    expect(rows.map((r) => within(r).getAllByRole('link')[0].textContent)).toEqual(['Indexing', 'Transactions', 'Old upload', 'Normal forms']);
    expect(within(rowOf('Indexing')).getByText(t('lectures.status.ready'))).toBeInTheDocument();
    expect(within(rowOf('Transactions')).getByText(t('lectures.status.failed'))).toBeInTheDocument();
    expect(within(rowOf('Old upload')).getByText(t('lectures.status.pending'))).toBeInTheDocument();
    expect(within(rowOf('Normal forms')).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    expect(within(rowOf('Indexing')).getByText('Uploaded 2 December 2026')).toBeInTheDocument();
    // Failed lectures can be opened too.
    expect(screen.getByRole('link', { name: 'Transactions' })).toHaveAttribute('href', expect.stringMatching(/\/courses\/.+\/lectures\/.+/));
    expect(screen.getByRole('link', { name: t('course.back') })).toHaveAttribute('href', '/courses');
  });

  it('every row opens with its name; "Open" is the highlighted action, "Upload again" for Failed; Rename and Delete are in "⋯"', async () => {
    const { course, lectures } = seed([
      { lecture_name: 'Indexing', summary_status: 'READY' },
      { lecture_name: 'Transactions', summary_status: 'FAILED' },
      { lecture_name: 'Old upload', summary_status: 'PENDING' },
      { lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(1) },
    ]);
    server.use(
      http.get('*/api/lectures/:lectureId/', async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    await openCourse(course.course_id);
    await screen.findByRole('link', { name: 'Indexing' });
    for (const lecture of lectures) {
      const name = lecture.lecture_name;
      const row = rowOf(name);
      const href = `/courses/${course.course_id}/lectures/${lecture.lecture_id}`;
      expect(within(row).getByRole('link', { name })).toHaveAttribute('href', href);
      const main =
        name === 'Transactions'
          ? within(row).getByRole('button', { name: t('lectures.replace.label', { name }) })
          : within(row).getByRole('link', { name: t('lectures.openLabel', { name }) });
      expect(main.className).toContain('bg-primary-container');
      if (main.tagName === 'A') expect(main).toHaveAttribute('href', href);
      // The main action, then the menu; no Rename or Delete button in the row itself.
      const menuButton = within(row).getByRole('button', { name: t('common.optionsFor', { name }) });
      expect(menuButton).toHaveAttribute('aria-haspopup', 'menu');
      expect(main.compareDocumentPosition(menuButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(row).queryByRole('button', { name: DELETE() })).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: t('lectures.rename.action') })).not.toBeInTheDocument();
    }
    expect(within(rowOf('Transactions')).queryByRole('link', { name: t('lectures.openLabel', { name: 'Transactions' }) })).not.toBeInTheDocument();
    expect(within(rowOf('Transactions')).getByText(t('lectures.hint.failed'))).toBeInTheDocument();
    // "Ready" is quiet (icon and text, no filled background), so it does not look like "Open";
    // the other statuses keep theirs.
    const ready = within(rowOf('Indexing')).getByText(t('lectures.status.ready'));
    expect(ready.className).not.toMatch(/(^|\s)bg-/);
    expect(within(rowOf('Transactions')).getByText(t('lectures.status.failed')).className).toContain('bg-error-container');
    for (const name of ['Indexing', 'Old upload', 'Normal forms']) {
      expect(within(rowOf(name)).queryByText(t('lectures.hint.failed'))).not.toBeInTheDocument();
      expect(within(rowOf(name)).queryByText(t('lectures.hint.slow'))).not.toBeInTheDocument();
    }
  });

  it('shows a loading state, then an empty state with one upload button', async () => {
    const { course } = seed();
    server.use(
      http.get('*/api/courses/:courseId/lectures/', async () => {
        await delay(50);
        return undefined;
      }),
    );
    await openCourse(course.course_id);
    expect(await screen.findByText(t('course.loading'))).toHaveAttribute('role', 'status');
    expect(await screen.findByText(t('lectures.empty.title'))).toBeInTheDocument();
    // One button per screen size: the header's from 640 px, the bottom bar's below (CSS hides the other).
    const [header, bar] = screen.getAllByRole('button', { name: t('lectures.upload.action') });
    expect(header.className).toContain('max-sm:hidden');
    expect(bar.closest('[data-bottom-bar]')?.className).toContain('sm:hidden');
    expect(screen.getAllByRole('button', { name: t('lectures.upload.action') })).toHaveLength(2);
  });

  it('shows an error with a retry that recovers', async () => {
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    let fail = true;
    server.use(
      http.get('*/api/courses/:courseId/lectures/', () => (fail ? HttpResponse.json({ error: 'Cannot connect to service' }, { status: 503 }) : undefined)),
    );
    await openCourse(course.course_id);
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert).toHaveTextContent(t('course.loadError'));
    expect(alert).toHaveTextContent(t('errors.serviceUnavailable'));
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('link', { name: 'Indexing' })).toBeInTheDocument();
  });

  it('a course that does not exist (404) and a malformed id both show "not found"', async () => {
    const requests: string[] = [];
    server.events.on('request:start', ({ request }) => requests.push(request.url));
    await openCourse('10000000-0000-4000-8000-0000000000ff');
    expect(await screen.findByRole('heading', { level: 2, name: t('course.notFound.title') })).toBeInTheDocument();

    requests.length = 0;
    await openCourse('not-a-uuid');
    expect(await screen.findAllByRole('heading', { level: 2, name: t('course.notFound.title') })).not.toHaveLength(0);
    expect(requests.filter((url) => url.includes('/lectures/'))).toEqual([]);
  });
});

describe('Course page: edit and delete the course', () => {
  it('edits the course with the shared dialog', async () => {
    const user = userEvent.setup();
    const { course } = seed();
    await openCourse(course.course_id);
    await user.click(await screen.findByRole('button', { name: t('courses.card.editLabel', { name: 'Databases' }) }));
    const name = within(screen.getByRole('dialog')).getByLabelText(t('courses.form.name'));
    await user.clear(name);
    await user.type(name, 'Database Systems');
    await user.click(screen.getByRole('button', { name: t('courses.form.editSubmit') }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Database Systems' })).toBeInTheDocument();
  });

  const deleteCourse = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Databases' }) }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
  };
  const courseUndo = () => within(screen.getByText(t('courses.delete.pending', { name: 'Databases' })).closest('[data-toast]') as HTMLElement);

  it('after confirming, goes to My courses with the course hidden and an Undo toast; Back shows "being deleted" with Undo', async () => {
    const user = userEvent.setup();
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    const { router } = await openCourse(course.course_id);
    await deleteCourse(user);
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses'));
    expect(screen.queryByRole('link', { name: 'Databases' })).not.toBeInTheDocument();
    expect(courseUndo().getByRole('button', { name: t('lectures.delete.undo') })).toBeInTheDocument();

    await act(() => router.navigate(-1));
    expect(await screen.findByText(t('course.deleting', { name: 'Databases' }))).toBeInTheDocument();
    expect(screen.getByText(t('lecture.deleting.undoable'))).toBeInTheDocument();
    // Nothing can start here: no upload, rename or delete.
    expect(screen.queryByRole('button', { name: t('lectures.upload.action') })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Indexing' })).not.toBeInTheDocument();
    // Its lecture pages say so too.
    await act(() => router.navigate(`/courses/${course.course_id}/lectures/${storedLectures()[0].lecture_id}`));
    expect(await screen.findByText(t('course.deleting', { name: 'Databases' }))).toBeInTheDocument();
    await act(() => router.navigate(-1));

    // Undo on the page: the course is back, and its toast is closed.
    const onPage = (await screen.findAllByRole('button', { name: t('lectures.delete.undo') })).find((b) => !b.closest('[data-toast]'));
    await user.click(onPage!);
    expect(await screen.findByRole('heading', { level: 2, name: 'Databases' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Indexing' })).toBeInTheDocument();
    expect(screen.queryByText(t('courses.delete.pending', { name: 'Databases' }))).not.toBeInTheDocument();
    expect(storedCourses()).toHaveLength(1);
  });

  it("its lectures' pending deletes keep their Undo while the course waits, and are dropped when its DELETE is sent", async () => {
    const user = userEvent.setup();
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'Indexing' }, { lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    await fromMenu(user, 'Indexing', DELETE());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    await deleteCourse(user);
    const lectureToast = () => screen.queryByText(t('lectures.delete.pending', { name: 'Indexing' }));
    expect(lectureToast()).toBeInTheDocument();
    // The course's toast closes: its DELETE goes; the lecture's delete goes with it (no DELETE of its own).
    await user.click(courseUndo().getByRole('button', { name: t('common.dismiss') }));
    await waitFor(() => expect(storedCourses()).toHaveLength(0));
    expect(lectureToast()).not.toBeInTheDocument();
    expect(deletes).toEqual([]);
  });

  it('undoing the course leaves its pending lecture delete as it was', async () => {
    const user = userEvent.setup();
    const { course } = seed([{ lecture_name: 'Indexing' }, { lecture_name: 'Joins' }]);
    const { router } = await openCourse(course.course_id);
    await fromMenu(user, 'Indexing', DELETE());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    await deleteCourse(user);
    await user.click(courseUndo().getByRole('button', { name: t('lectures.delete.undo') }));
    await act(() => router.navigate(`/courses/${course.course_id}`));
    expect(await screen.findByRole('link', { name: 'Joins' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Indexing' })).not.toBeInTheDocument();
    expect(screen.getByText(t('lectures.delete.pending', { name: 'Indexing' }))).toBeInTheDocument();
  });

  it('a failed course delete brings the course back, on My courses and on its page', async () => {
    const user = userEvent.setup();
    server.use(http.delete('*/api/courses/:id/delete/', () => HttpResponse.json(RAG_DOWN, { status: 503 })));
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    const { router } = await openCourse(course.course_id);
    await deleteCourse(user);
    await user.click(courseUndo().getByRole('button', { name: t('common.dismiss') }));
    expect(await screen.findByText(t('courses.delete.failed', { name: 'Databases' }))).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Databases' })).toBeInTheDocument();
    await act(() => router.navigate(`/courses/${course.course_id}`));
    expect(await screen.findByRole('link', { name: 'Indexing' })).toBeInTheDocument();
  });
});

describe('Course page: rename', () => {
  async function openRename(lectureName: string) {
    const user = userEvent.setup();
    await fromMenu(user, lectureName, t('lectures.rename.action'));
    const dialog = screen.getByRole('dialog', { name: t('lectures.rename.title') });
    return { user, dialog, field: within(dialog).getByLabelText(t('lectures.rename.name')) };
  }

  it('saves a trimmed name', async () => {
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    await openCourse(course.course_id);
    const { user, dialog, field } = await openRename('Indexing');
    expect(field).toHaveValue('Indexing');
    await user.clear(field);
    await user.type(field, '  B+ trees  ');
    await user.click(within(dialog).getByRole('button', { name: t('lectures.rename.submit') }));
    expect(await screen.findByRole('link', { name: 'B+ trees' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(storedLectures()[0].lecture_name).toBe('B+ trees');
  });

  it('refuses an empty name, the same name and another lecture’s name inside the dialog', async () => {
    const { course } = seed([{ lecture_name: 'Indexing' }, { lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    const { user, dialog, field } = await openRename('Indexing');
    const submit = within(dialog).getByRole('button', { name: t('lectures.rename.submit') });

    await user.clear(field);
    await user.type(field, '   ');
    await user.click(submit);
    expect(field).toHaveAccessibleDescription(t('errors.required'));

    await user.clear(field);
    await user.type(field, 'Indexing');
    await user.click(submit);
    expect(field).toHaveAccessibleDescription(t('errors.lectureNameSame'));

    await user.clear(field);
    await user.type(field, 'JOINS');
    await user.click(submit);
    expect(field).toHaveAccessibleDescription(t('errors.lectureNameTaken'));
    expect(storedLectures().map((l) => l.lecture_name)).toEqual(['Indexing', 'Joins']);
  });

  it('shows the server’s duplicate error under the field (renamed in another tab)', async () => {
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    server.use(
      http.put('*/api/courses/:courseId/lectures/:lectureId/update-name/', () =>
        HttpResponse.json({ error: 'Lecture name "Joins" already exists in this course' }, { status: 400 }),
      ),
    );
    await openCourse(course.course_id);
    const { user, dialog, field } = await openRename('Indexing');
    await user.clear(field);
    await user.type(field, 'Joins');
    await user.click(within(dialog).getByRole('button', { name: t('lectures.rename.submit') }));
    await waitFor(() => expect(field).toHaveAccessibleDescription(t('errors.lectureNameTaken')));
  });
});

describe('Course page: upload', () => {
  const pdf = (name = 'Week 3 - Trees.pdf', content = '%PDF-1.7') => new File([content], name, { type: 'application/pdf' });

  async function openUpload(options?: Parameters<typeof userEvent.setup>[0]) {
    const user = userEvent.setup(options);
    // The header's button (the phone bar has the same one; CSS shows one of them).
    await user.click((await screen.findAllByRole('button', { name: t('lectures.upload.action') }))[0]);
    const dialog = screen.getByRole('dialog', { name: t('lectures.upload.title') });
    return {
      user,
      dialog,
      file: within(dialog).getByLabelText(t('lectures.upload.file')),
      name: within(dialog).getByLabelText(t('lectures.upload.name')),
      submit: within(dialog).getByRole('button', { name: t('lectures.upload.submit') }),
    };
  }

  it('prefills the name from the file, uploads, and the row appears as Processing', async () => {
    const { course } = seed();
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', async () => {
        await delay(30);
        return undefined;
      }),
    );
    await openCourse(course.course_id);
    const { user, file, name, submit, dialog } = await openUpload();
    await user.upload(file, pdf());
    expect(name).toHaveValue('Week 3 - Trees');
    await user.click(submit);
    // The whole file is sent at once in tests: "saving on the server" while waiting for the answer.
    expect(await within(dialog).findByText(t('lectures.upload.saving'))).toBeInTheDocument();
    expect(within(dialog).getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');

    expect(await screen.findByRole('link', { name: 'Week 3 - Trees' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(rowOf('Week 3 - Trees')).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    expect(screen.getByText(t('lectures.upload.done', { name: 'Week 3 - Trees' }))).toBeInTheDocument();
  });

  it('keeps a name the student typed when the file changes', async () => {
    const { course } = seed();
    await openCourse(course.course_id);
    const { user, file, name } = await openUpload();
    await user.type(name, 'Lecture 3');
    await user.upload(file, pdf());
    expect(name).toHaveValue('Lecture 3');
  });

  it('checks type, empty file, size, missing file and duplicate names before sending', async () => {
    const posts: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST') posts.push(request.url);
    });
    const { course } = seed([{ lecture_name: 'Week 3 - Trees' }]);
    await openCourse(course.course_id);
    const { user, file, name, submit } = await openUpload({ applyAccept: false });

    await user.click(submit);
    expect(file).toHaveAccessibleDescription(expect.stringContaining(t('errors.lectureFileMissing')));

    await user.upload(file, new File(['text'], 'notes.txt', { type: 'text/plain' }));
    await user.click(submit);
    expect(file).toHaveAccessibleDescription(expect.stringContaining(t('errors.lectureFileType')));

    await user.upload(file, pdf('empty.pdf', ''));
    await user.click(submit);
    expect(file).toHaveAccessibleDescription(expect.stringContaining(t('errors.lectureFileEmpty')));

    const big = pdf('big.pdf');
    Object.defineProperty(big, 'size', { value: MAX_LECTURE_FILE_BYTES + 1 });
    await user.upload(file, big);
    await user.click(submit);
    expect(file).toHaveAccessibleDescription(expect.stringContaining(t('errors.lectureFileTooLarge', { max: 50 })));

    await user.upload(file, pdf('week 3 - trees.pdf'));
    await user.clear(name);
    await user.type(name, 'week 3 - TREES');
    await user.click(submit);
    expect(name).toHaveAccessibleDescription(t('errors.lectureNameTaken'));
    expect(posts).toEqual([]);
  });

  it('"Stop" during the upload aborts it and closes', async () => {
    const { course } = seed();
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    await openCourse(course.course_id);
    const { user, file, submit, dialog } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    expect(await within(dialog).findByText(t('lectures.upload.sending'))).toBeInTheDocument();
    expect(within(dialog).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.stop') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Nothing reached the server yet: no "may still be saved" message.
    expect(screen.queryByText(t('lectures.upload.cancelledAfterSend', { name: 'Week 3 - Trees' }))).not.toBeInTheDocument();
  });

  it('closed while it sends: it goes on, "Show" brings it back, and the end is told', async () => {
    const { course } = seed([{ lecture_name: 'Joins' }]);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let posts = 0;
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', async () => {
        posts += 1;
        await gate;
        return undefined;
      }),
    );
    await openCourse(course.course_id);
    const { user, file, submit, dialog } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    await within(dialog).findByText(t('lectures.upload.sending'));
    await user.click(within(dialog).getByRole('button', { name: t('common.close') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(t('lectures.upload.running', { name: 'Week 3 - Trees' }))).toBeInTheDocument();
    // Another window meanwhile does not stop it.
    await user.click(screen.getByRole('button', { name: t('courses.card.editLabel', { name: course.course_name }) }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('common.cancel') }));
    await user.click(screen.getByRole('button', { name: t('lectures.upload.show') }));
    expect(within(screen.getByRole('dialog')).getByRole('progressbar')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    release();
    expect(await screen.findByText(t('lectures.upload.done', { name: 'Week 3 - Trees' }))).toBeInTheDocument();
    expect(screen.queryByText(t('lectures.upload.running', { name: 'Week 3 - Trees' }))).not.toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it('closed before sending: the file and the name are there when it is opened again; after "Cancel" they are not', async () => {
    const { course } = seed();
    await openCourse(course.course_id);
    const first = await openUpload();
    await first.user.upload(first.file, pdf());
    await first.user.clear(first.name);
    await first.user.type(first.name, 'My name');
    await first.user.keyboard('{Escape}');
    const second = await openUpload();
    expect(second.name).toHaveValue('My name');
    expect(within(second.dialog).getByText('Week 3 - Trees.pdf')).toBeInTheDocument();
    await second.user.click(within(second.dialog).getByRole('button', { name: t('common.cancel') }));
    const third = await openUpload();
    expect(third.name).toHaveValue('');
    expect(within(third.dialog).getByText(t('lectures.upload.drop'))).toBeInTheDocument();
  });

  it('no answer after the file was sent: refreshes the list and asks to check it before retrying', async () => {
    const { course } = seed();
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', () => {
        // The server saved it, but the gateway answered 500.
        seedLectures([makeLecture(course, { lecture_name: 'Week 3 - Trees', summary_status: 'PROCESSING', created_at: new Date().toISOString() })]);
        return new HttpResponse('<h1>Server Error</h1>', { status: 500, headers: { 'Content-Type': 'text/html' } });
      }),
    );
    await openCourse(course.course_id);
    const { user, file, submit, dialog } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    expect(await within(dialog).findByText(t('lectures.upload.unknown', { name: 'Week 3 - Trees' }))).toBeInTheDocument();
    // The footer button (the × in the title bar has the same name).
    await user.click(within(dialog).getAllByRole('button', { name: t('common.close') }).at(-1)!);
    expect(await screen.findByRole('link', { name: 'Week 3 - Trees' })).toBeInTheDocument();
  });

  it('a 400 from the server shows under the field and the student can fix it', async () => {
    const { course } = seed();
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', () =>
        HttpResponse.json({ error: 'Only PDF, Word, and PowerPoint files are allowed' }, { status: 400 }),
      ),
    );
    await openCourse(course.course_id);
    const { user, file, submit } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    await waitFor(() => expect(file).toHaveAccessibleDescription(expect.stringContaining(t('errors.lectureFileType'))));
    expect(submit).toBeEnabled();
  });

  it.each([
    [400, 'INVALID_MULTIPART', 'fileBroken'],
    [400, 'EMPTY_FILE', 'lectureFileEmpty'],
    [413, 'FILE_TOO_LARGE', 'lectureFileTooLarge'],
    [415, 'INVALID_FILE_TYPE', 'fileContent'],
    [422, 'MALICIOUS_FILE', 'fileUnsafe'],
    [422, 'SOMETHING_NEW', 'fileRefused'],
  ] as const)('the gateway refuses the file (%i %s): why, and another file is asked for', async (status, reason, key) => {
    const { course } = seed();
    server.use(http.post('*/api/courses/:courseId/lectures/upload/', () => HttpResponse.json({ error: 'The server says', reason }, { status })));
    await openCourse(course.course_id);
    const { user, dialog, file, submit } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    await waitFor(() => expect(file).toHaveAccessibleDescription(expect.stringContaining(t(`errors.${key}`, { max: 50 }))));
    expect(within(dialog).queryByText(pdf().name)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/server says/)).not.toBeInTheDocument();
    expect(submit).toHaveTextContent(t('lectures.upload.submit'));
  });

  it.each([
    [504, 'ANTIVIRUS_TIMEOUT', 'fileScanSlow'],
    [503, 'ANTIVIRUS_UNAVAILABLE', 'fileScanOff'],
    [503, 'SOMETHING_NEW', 'fileNotTaken'],
  ] as const)('the gateway could not check the file (%i %s): it stays, and "Try again" sends it', async (status, reason, key) => {
    const { course } = seed();
    let refuse = true;
    server.use(http.post('*/api/courses/:courseId/lectures/upload/', () => (refuse ? HttpResponse.json({ error: 'The server says', reason }, { status }) : undefined)));
    await openCourse(course.course_id);
    const { user, dialog, file, submit } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    // Nothing was saved: it does not say "we are not sure".
    expect(await within(dialog).findByText(t(`errors.${key}`))).toBeInTheDocument();
    expect(within(dialog).getByText(pdf().name)).toBeInTheDocument();
    expect(submit).toHaveTextContent(t('common.retry'));
    refuse = false;
    await user.click(submit);
    expect(await screen.findByRole('link', { name: 'Week 3 - Trees' })).toBeInTheDocument();
  });

  it('asks before leaving the page during an upload', async () => {
    const { course } = seed();
    server.use(
      http.post('*/api/courses/:courseId/lectures/upload/', async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const { router } = await openCourse(course.course_id);
    const { user, file, submit, dialog } = await openUpload();
    await user.upload(file, pdf());
    await user.click(submit);
    await within(dialog).findByText(t('lectures.upload.sending'));

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await act(() => router.navigate('/'));
    expect(within(dialog).getByText(t('lectures.upload.leaveWarning'))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.stay') }));
    expect(router.state.location.pathname).toBe(`/courses/${course.course_id}`);

    await act(() => router.navigate('/'));
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.leave') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('Course page: processing status', () => {
  /** The next check of this lecture finds it finished (as GET /api/lectures/<id>/ does in the backend). */
  function onNextCheck(lectureId: string, status: 'READY' | 'FAILED' = 'READY') {
    server.use(
      http.get(
        '*/api/lectures/:lectureId/',
        ({ params }) => {
          if (params.lectureId === lectureId) setStoredStatus(lectureId, status);
          return undefined;
        },
        { once: true },
      ),
    );
  }

  it('checks a processing lecture, updates its row and announces it when it is ready', async () => {
    const { course, lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(1) }]);
    onNextCheck(lectures[0].lecture_id);
    await openCourse(course.course_id);
    await waitFor(() => expect(within(rowOf('Normal forms')).getByText(t('lectures.status.ready'))).toBeInTheDocument());
    expect(screen.getByText(t('lectures.announce.ready', { name: 'Normal forms' }))).toHaveAttribute('aria-live', 'polite');
  });

  it('announces a failure', async () => {
    const { course, lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(1) }]);
    onNextCheck(lectures[0].lecture_id, 'FAILED');
    await openCourse(course.course_id);
    await waitFor(() => expect(within(rowOf('Normal forms')).getByText(t('lectures.status.failed'))).toBeInTheDocument());
    expect(screen.getByText(t('lectures.announce.failed', { name: 'Normal forms' }))).toBeInTheDocument();
  });

  it('late after 10 minutes: Processing at 9:50, "Delayed" at 10:05, still checked; ready later → row and toast', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { course, lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: new Date(Date.now() - 9 * 60_000 - 50_000).toISOString() }]);
    let checks = 0;
    server.use(
      http.get('*/api/lectures/:lectureId/', () => {
        checks += 1;
        return undefined;
      }),
    );
    await openCourse(course.course_id);
    const row = await screen.findByRole('link', { name: 'Normal forms' }).then(() => rowOf('Normal forms'));
    await waitFor(() => expect(checks).toBe(1));
    expect(within(row).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    expect(within(row).queryByText(t('lectures.hint.slow'))).not.toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(15_000)); // the next check, at 10:05
    expect(await within(row).findByText(t('lectures.status.stuck'))).toBeInTheDocument();
    expect(within(row).getByText(t('lectures.hint.slow'))).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: t('lectures.replace.label', { name: 'Normal forms' }) })).toBeInTheDocument();
    expect(checks).toBe(2);

    // No click: the next automatic check (30 s later) finds it ready.
    onNextCheck(lectures[0].lecture_id);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await within(rowOf('Normal forms')).findByText(t('lectures.status.ready'))).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2_000)); // the ready toast's batching window
    expect(await screen.findByText(t('lectures.readyToast.one', { name: 'Normal forms' }))).toBeInTheDocument();
  });

  it('an old processing lecture shows "Taking longer" only after a check still says PROCESSING; "Check again" re-checks', async () => {
    const { course, lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(3 * 60) }]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(
        '*/api/lectures/:lectureId/',
        async () => {
          await gate;
          return undefined;
        },
        { once: true },
      ),
    );
    await openCourse(course.course_id);
    const row = await screen.findByRole('link', { name: 'Normal forms' }).then(() => rowOf('Normal forms'));
    // Before its first check on this visit: Processing, not Stuck.
    expect(within(row).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    release();
    expect(await within(row).findByText(t('lectures.status.stuck'))).toBeInTheDocument();
    // A short chip, and the sentence once (under the name), not the same words twice.
    expect(within(row).getByText('Delayed')).toBeInTheDocument();
    expect(within(row).getByText('The summary is taking longer than usual. Wait a little, or upload the lecture again.')).toBeInTheDocument();
    expect(within(row).getAllByText(/longer than usual/)).toHaveLength(1);
    // "Upload again" next to "Check again"; the main action is still "Open".
    const checkAgain = within(row).getByRole('button', { name: t('lectures.checkAgainLabel', { name: 'Normal forms' }) });
    const uploadAgain = within(row).getByRole('button', { name: t('lectures.replace.label', { name: 'Normal forms' }) });
    expect(checkAgain.compareDocumentPosition(uploadAgain) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(checkAgain.parentElement).toBe(uploadAgain.parentElement);
    expect(within(row).getByRole('link', { name: t('lectures.openLabel', { name: 'Normal forms' }) })).toBeInTheDocument();

    onNextCheck(lectures[0].lecture_id);
    await userEvent.click(within(row).getByRole('button', { name: t('lectures.checkAgainLabel', { name: 'Normal forms' }) }));
    expect(await within(rowOf('Normal forms')).findByText(t('lectures.status.ready'))).toBeInTheDocument();
  });

  it('after 3 failed checks in a row: "Couldn\'t check the status" (not Stuck or Failed), no more checks; "Check again" recovers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { course, lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: minutesAgo(3 * 60) }]);
    let checks = 0;
    server.use(
      http.get('*/api/lectures/:lectureId/', () => {
        checks += 1;
        return HttpResponse.json({ error: 'Summarizer down' }, { status: 503 });
      }),
    );
    await openCourse(course.course_id);
    const row = await screen.findByRole('link', { name: 'Normal forms' }).then(() => rowOf('Normal forms'));
    await waitFor(() => expect(checks).toBe(1));
    expect(within(row).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(6_100));
    await waitFor(() => expect(checks).toBe(3));
    expect(await within(row).findByText(t('lectures.status.checkFailed'))).toBeInTheDocument();
    expect(within(row).queryByText(t('lectures.status.stuck'))).not.toBeInTheDocument();
    expect(within(row).queryByText(t('lectures.status.failed'))).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(checks).toBe(3);

    server.resetHandlers();
    onNextCheck(lectures[0].lecture_id);
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(
      within(row).getByRole('button', { name: t('lectures.checkAgainLabel', { name: 'Normal forms' }) }),
    );
    expect(await within(rowOf('Normal forms')).findByText(t('lectures.status.ready'))).toBeInTheDocument();
  });
});

describe('Course page: delete (confirm, then undo, then what the server says)', () => {
  /** Delete button of the row, then "Delete" in the confirmation. */
  async function deleteRow(name: string, user = userEvent.setup()) {
    await fromMenu(user, name, DELETE());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
  }
  const undoButtons = () => screen.queryAllByRole('button', { name: t('lectures.delete.undo') });
  const toastOf = (text: string) => screen.getByText(text).closest('[data-toast]') as HTMLElement;
  const toasts = () => document.querySelectorAll('[data-toast]');

  it('asks first, with the name and what will be lost; Cancel (focused) keeps it and sends nothing', async () => {
    const user = userEvent.setup();
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    await openCourse(course.course_id);
    await fromMenu(user, 'Indexing', DELETE());
    const dialog = screen.getByRole('alertdialog', { name: t('common.deleteTitle', { name: 'Indexing' }) });
    expect(within(dialog).getByText(t('lectures.delete.confirmBody'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('common.cancel') })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Indexing' })).toBeInTheDocument();
    expect(toasts()).toHaveLength(0);
    await delay(30);
    expect(deletes).toEqual([]);
  });

  it('after confirming: hidden at once, "Deleting…" with a filled Undo and a countdown; Undo brings it back and nothing is deleted', async () => {
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'Indexing' }, { lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    await deleteRow('Indexing');
    expect(screen.queryByRole('link', { name: 'Indexing' })).not.toBeInTheDocument();
    expect(screen.getByText('1 lecture')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 3, name: t('lectures.title') })).toHaveFocus());
    const toast = toastOf(t('lectures.delete.pending', { name: 'Indexing' }));
    expect(within(toast).getByTestId('toast-countdown')).toBeInTheDocument();
    // Focus went back to the list (by code, after a click): that must not pause the countdown.
    expect(toast.closest('[data-toast]')).not.toHaveAttribute('data-paused');
    expect(within(toast).getByRole('button', { name: t('lectures.delete.undo') }).className).toContain('bg-primary');
    await userEvent.click(undoButtons()[0]);
    expect(screen.getByRole('link', { name: 'Indexing' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Indexing' })).toHaveFocus());
    await delay(30);
    expect(deletes).toEqual([]);
  });

  it('nothing says "deleted" before the server confirms: after 10 s the same toast follows the DELETE, then says deleted', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const deletes = watchLectureDeletes();
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', async () => {
        await answered;
        return undefined; // then the in-memory service deletes it
      }),
    );
    const { course, lectures } = seed([{ lecture_name: 'Indexing' }]);
    await openCourse(course.course_id);
    await deleteRow('Indexing', userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    const pending = t('lectures.delete.pending', { name: 'Indexing' });
    const done = t('lectures.delete.done', { name: 'Indexing' });

    await act(() => vi.advanceTimersByTimeAsync(9_900));
    expect(deletes).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    await waitFor(() => expect(deletes).toEqual([lectures[0].lecture_id]));
    // Sent, not answered: still "Deleting…", no Undo, no countdown, and no "deleted" anywhere.
    const toast = toastOf(pending);
    expect(undoButtons()).toHaveLength(0);
    expect(within(toast).queryByTestId('toast-countdown')).not.toBeInTheDocument();
    expect(screen.queryByText(done)).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(15_000)); // no auto-close while it is on its way (the request's own timeout is 20 s)
    expect(screen.getByText(pending)).toBeInTheDocument();

    release();
    expect(await screen.findByText(done)).toBeInTheDocument();
    expect(toasts()).toHaveLength(1); // the same toast, changed in place
    await waitFor(() => expect(storedLectures()).toHaveLength(0));
    expect(await screen.findByText(t('lectures.empty.title'))).toBeInTheDocument();
  });

  it('closing the toast with its X, or a newer toast pushing it out, sends the DELETE at once', async () => {
    const deletes = watchLectureDeletes();
    const { course, lectures } = seed([1, 2, 3, 4, 5].map((n) => ({ lecture_name: `L${n}` })));
    await openCourse(course.course_id);
    await deleteRow('L1');
    await userEvent.click(screen.getByRole('button', { name: t('common.dismiss') }));
    await waitFor(() => expect(deletes).toEqual([lectures[0].lecture_id]));

    // At most 3 toasts: the 4th pushes out the oldest, whose lecture is then deleted.
    for (const name of ['L2', 'L3', 'L4', 'L5']) await deleteRow(name);
    await waitFor(() => expect(deletes).toEqual([lectures[0].lecture_id, lectures[1].lecture_id]));
    expect(undoButtons()).toHaveLength(3);
  });

  it('several deletes: each has its own toast and undo', async () => {
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'L1' }, { lecture_name: 'L2' }]);
    await openCourse(course.course_id);
    await deleteRow('L1');
    await deleteRow('L2');
    expect(undoButtons()).toHaveLength(2);
    await userEvent.click(within(toastOf(t('lectures.delete.pending', { name: 'L2' }))).getByRole('button', { name: t('lectures.delete.undo') }));
    expect(screen.getByRole('link', { name: 'L2' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'L1' })).not.toBeInTheDocument();
    expect(deletes).toEqual([]);
  });

  it('a refetch during the window does not bring the lecture back, here or on My courses', async () => {
    const { course } = seed([{ lecture_name: 'Indexing' }, { lecture_name: 'Joins' }]);
    const { queryClient, router } = await openCourse(course.course_id);
    await deleteRow('Indexing');
    await act(() => queryClient.invalidateQueries());
    expect(screen.queryByRole('link', { name: 'Indexing' })).not.toBeInTheDocument();

    await act(() => router.navigate('/courses'));
    const card = (await screen.findByRole('link', { name: 'Databases' })).closest('article') as HTMLElement;
    expect(within(card).getByText('1 lecture')).toBeInTheDocument();
    expect(within(card).queryByText('Indexing')).not.toBeInTheDocument();
    expect(within(card).getByText('Joins')).toBeInTheDocument();
    // Moving between pages does not cancel it: the undo toast is still there.
    expect(undoButtons()).toHaveLength(1);
  });

  it('503 (search down): the same toast says it failed, with Retry; the lecture comes back; Retry deletes it', async () => {
    const { course, lectures } = seed([{ lecture_name: 'Indexing' }]);
    let ragDown = true;
    server.use(
      http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', () => (ragDown ? HttpResponse.json(RAG_DOWN, { status: 503 }) : undefined)),
    );
    await openCourse(course.course_id);
    await deleteRow('Indexing');
    await userEvent.click(screen.getByRole('button', { name: t('common.dismiss') })); // "delete now"
    const error = await screen.findByText(t('lectures.delete.failed', { name: 'Indexing' }));
    expect(error).toHaveAttribute('role', 'alert');
    expect(screen.queryByText(t('lectures.delete.done', { name: 'Indexing' }))).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Indexing' })).toBeInTheDocument();
    expect(storedLectures()).toHaveLength(1);

    ragDown = false;
    await userEvent.click(within(toastOf(t('lectures.delete.failed', { name: 'Indexing' }))).getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText(t('lectures.delete.done', { name: 'Indexing' }))).toBeInTheDocument();
    expect(toasts()).toHaveLength(1); // Retry changed the same toast
    await waitFor(() => expect(storedLectures()).toHaveLength(0));
    expect(screen.queryByRole('link', { name: 'Indexing' })).not.toBeInTheDocument();
    expect(storedLectures().map((l) => l.lecture_id)).not.toContain(lectures[0].lecture_id);
  });

  it('a failure after the window: the waiting toast turns into the error in place', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', () => HttpResponse.json(RAG_DOWN, { status: 503 })));
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    await openCourse(course.course_id);
    await deleteRow('Indexing', userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    await act(() => vi.advanceTimersByTimeAsync(10_100));
    expect(await screen.findByText(t('lectures.delete.failed', { name: 'Indexing' }))).toBeInTheDocument();
    expect(toasts()).toHaveLength(1);
    expect(screen.getByRole('button', { name: t('common.retry') })).toBeInTheDocument();
  });

  it('ending the session during the window cancels the delete and closes its toast', async () => {
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    await openCourse(course.course_id);
    await deleteRow('Indexing');
    act(() => signOut());
    expect(undoButtons()).toHaveLength(0);
    expect(screen.queryByText(t('lectures.delete.pending', { name: 'Indexing' }))).not.toBeInTheDocument();
    await delay(30);
    expect(deletes).toEqual([]);
    expect(storedLectures()).toHaveLength(1);
  });
});

describe('Course page: escape closes the upload dialog when idle', () => {
  it('closes', async () => {
    const { course } = seed();
    await openCourse(course.course_id);
    await userEvent.click((await screen.findAllByRole('button', { name: t('lectures.upload.action') }))[0]);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Course page: upload again (failed lecture)', () => {
  const pdf = (name: string) => new File(['%PDF-1.7'], name, { type: 'application/pdf' });

  /** Lecture uploads and deletes, in the order the server received them. */
  function watchWrites() {
    const seen: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/lectures/upload/')) seen.push('upload');
      if (request.method === 'DELETE' && /lectures\/[^/]+\/delete\/$/.test(request.url)) seen.push('delete');
    });
    return seen;
  }

  async function openReplace(name: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('lectures.replace.label', { name }) }));
    // Its own title, not "Upload a lecture".
    const dialog = screen.getByRole('dialog', { name: t('lectures.replace.action') });
    return {
      user,
      dialog,
      file: within(dialog).getByLabelText(t('lectures.upload.file')),
      name: within(dialog).getByLabelText(t('lectures.upload.name')),
      submit: within(dialog).getByRole('button', { name: t('lectures.upload.submit') }),
    };
  }

  it('opens with the name and one sentence; the old lecture is deleted only after the server saved the new file', async () => {
    const writes = watchWrites();
    const { course } = seed([
      { lecture_name: 'Trees', summary_status: 'FAILED' },
      { lecture_name: 'Joins', summary_status: 'READY' },
    ]);
    await openCourse(course.course_id);
    const { user, dialog, file, name, submit } = await openReplace('Trees');
    expect(dialog).toHaveAccessibleDescription(t('lectures.replace.body'));
    expect(name).toHaveValue('Trees');
    await user.upload(file, pdf('trees-v2.pdf'));
    expect(name).toHaveValue('Trees'); // the name stays (the new file takes the old one's name)
    await user.click(submit);

    await waitFor(() => expect(storedLectures().map((l) => [l.lecture_name, l.summary_status])).toEqual([['Joins', 'READY'], ['Trees', 'PROCESSING']]));
    expect(writes).toEqual(['upload', 'delete']);
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Trees' })).toHaveLength(1));
    expect(within(rowOf('Trees')).getByText(t('lectures.status.processing'))).toBeInTheDocument();
    expect(screen.getByText(t('lectures.upload.done', { name: 'Trees' }))).toBeInTheDocument();
    // "Upload again" left with the old row: focus continues from the list's heading.
    await waitFor(() => expect(screen.getByRole('heading', { level: 3, name: t('lectures.title') })).toHaveFocus());
  });

  it('the new file may take the old name, not another lecture’s', async () => {
    const { course } = seed([
      { lecture_name: 'Trees', summary_status: 'FAILED' },
      { lecture_name: 'Joins', summary_status: 'READY' },
    ]);
    await openCourse(course.course_id);
    const { user, file, name, submit } = await openReplace('Trees');
    await user.upload(file, pdf('x.pdf'));
    await user.clear(name);
    await user.type(name, 'JOINS');
    await user.click(submit);
    expect(name).toHaveAccessibleDescription(t('errors.lectureNameTaken'));
    expect(storedLectures()).toHaveLength(2);
  });

  it('the upload fails: nothing is deleted', async () => {
    const writes = watchWrites();
    const { course } = seed([{ lecture_name: 'Trees', summary_status: 'FAILED' }]);
    server.use(http.post('*/api/courses/:courseId/lectures/upload/', () => HttpResponse.json({ error: 'Only PDF, Word, and PowerPoint files are allowed' }, { status: 400 })));
    await openCourse(course.course_id);
    const { user, file, submit } = await openReplace('Trees');
    await user.upload(file, pdf('x.pdf'));
    await user.click(submit);
    expect(await screen.findByText(t('errors.lectureFileType'))).toBeInTheDocument();
    expect(writes).toEqual(['upload']);
    expect(storedLectures().map((l) => l.summary_status)).toEqual(['FAILED']);
  });

  it('late lecture: "Upload again" opens the same dialog, which does not say it failed; the old one goes after the upload', async () => {
    const writes = watchWrites();
    const { course, lectures } = seed([{ lecture_name: 'Trees', summary_status: 'PROCESSING', created_at: minutesAgo(15) }]);
    await openCourse(course.course_id);
    await screen.findByRole('link', { name: 'Trees' });
    expect(await within(rowOf('Trees')).findByText(t('lectures.status.stuck'))).toBeInTheDocument();
    const { user, dialog, file, name, submit } = await openReplace('Trees');
    expect(dialog).toHaveAccessibleDescription(t('lectures.replace.body'));
    for (const failedText of [t('lectures.hint.failed'), t('lecture.failed.title'), t('lecture.failed.body'), t('lectures.status.failed')]) {
      expect(within(dialog).queryByText(failedText)).not.toBeInTheDocument();
    }
    expect(name).toHaveValue('Trees');
    await user.upload(file, pdf('trees-v2.pdf'));
    await user.click(submit);

    await waitFor(() => expect(writes).toEqual(['upload', 'delete']));
    await waitFor(() => expect(storedLectures()).toHaveLength(1));
    expect(storedLectures()[0].lecture_id).not.toBe(lectures[0].lecture_id);
    expect(storedLectures()[0]).toMatchObject({ lecture_name: 'Trees', summary_status: 'PROCESSING' });
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Trees' })).toHaveLength(1));
  });

  it('late lecture: the upload fails, so the old lecture stays (nothing is deleted)', async () => {
    const writes = watchWrites();
    const { course, lectures } = seed([{ lecture_name: 'Trees', summary_status: 'PROCESSING', created_at: minutesAgo(15) }]);
    server.use(http.post('*/api/courses/:courseId/lectures/upload/', () => HttpResponse.json({ error: 'Only PDF, Word, and PowerPoint files are allowed' }, { status: 400 })));
    await openCourse(course.course_id);
    await screen.findByRole('link', { name: 'Trees' });
    expect(await within(rowOf('Trees')).findByText(t('lectures.status.stuck'))).toBeInTheDocument();
    const { user, file, submit } = await openReplace('Trees');
    await user.upload(file, pdf('x.pdf'));
    await user.click(submit);
    expect(await screen.findByText(t('errors.lectureFileType'))).toBeInTheDocument();
    expect(writes).toEqual(['upload']);
    expect(storedLectures().map((l) => [l.lecture_id, l.summary_status])).toEqual([[lectures[0].lecture_id, 'PROCESSING']]);
  });

  it('deleting the old one fails: both stay, and a short message says so', async () => {
    const { course } = seed([{ lecture_name: 'Trees', summary_status: 'FAILED' }]);
    server.use(http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', () => HttpResponse.json(RAG_DOWN, { status: 503 })));
    await openCourse(course.course_id);
    const { user, file, submit } = await openReplace('Trees');
    await user.upload(file, pdf('x.pdf'));
    await user.click(submit);
    expect(await screen.findByText(t('lectures.replace.failed', { name: 'Trees' }))).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Trees' })).toHaveLength(2));
    expect(storedLectures()).toHaveLength(2);
  });
});

describe('Course page: drop a file', () => {
  const pdf = (name: string) => new File(['%PDF-1.7'], name, { type: 'application/pdf' });
  const drag = (files: File[]) => ({ dataTransfer: { files, types: ['Files'], dropEffect: 'none' } });

  it('a file dropped anywhere on the page opens the dialog with it chosen', async () => {
    const { course } = seed([{ lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    await screen.findByRole('link', { name: 'Joins' });
    fireEvent.dragOver(document.body, drag([pdf('Week 4.pdf')]));
    expect(screen.getByText(t('lectures.upload.dropHere'))).toBeInTheDocument();
    fireEvent.drop(document.body, drag([pdf('Week 4.pdf')]));
    const dialog = screen.getByRole('dialog', { name: t('lectures.upload.title') });
    expect(within(dialog).getByLabelText(t('lectures.upload.name'))).toHaveValue('Week 4');
    expect(within(dialog).getByLabelText(t('lectures.upload.file'))).toHaveAccessibleDescription(expect.stringContaining('Week 4.pdf'));
    expect(screen.queryByText(t('lectures.upload.dropHere'))).not.toBeInTheDocument();
  });

  it('more than one file: the dialog says one file at a time', async () => {
    const { course } = seed([{ lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    await screen.findByRole('link', { name: 'Joins' });
    fireEvent.drop(document.body, drag([pdf('a.pdf'), pdf('b.pdf')]));
    const dialog = screen.getByRole('dialog', { name: t('lectures.upload.title') });
    expect(within(dialog).getByText(t('errors.lectureOneFile'))).toBeInTheDocument();
    expect(within(dialog).getByLabelText(t('lectures.upload.name'))).toHaveValue('');
  });

  it('the dialog’s drop zone: a drag-over state, a drop chooses the file, two files say one at a time', async () => {
    const user = userEvent.setup();
    const { course } = seed([{ lecture_name: 'Joins' }]);
    await openCourse(course.course_id);
    await user.click((await screen.findAllByRole('button', { name: t('lectures.upload.action') }))[0]);
    const dialog = screen.getByRole('dialog', { name: t('lectures.upload.title') });
    const input = within(dialog).getByLabelText(t('lectures.upload.file'));
    const zone = input.parentElement as HTMLElement;
    // Nothing chosen: only the invitation, no "No file chosen" line.
    expect(zone).toHaveTextContent(new RegExp(`^${t('lectures.upload.drop')}$`));
    fireEvent.dragOver(zone, drag([pdf('a.pdf')]));
    expect(zone.className).toContain('bg-primary-container');
    expect(zone.className).toContain('ring-2');
    expect(within(zone).getByText(t('lectures.upload.dropHere'))).toBeInTheDocument();
    fireEvent.dragLeave(zone);
    expect(zone.className).not.toContain('bg-primary-container');
    fireEvent.drop(zone, drag([pdf('a.pdf'), pdf('b.pdf')]));
    expect(within(dialog).getByText(t('errors.lectureOneFile'))).toBeInTheDocument();
    fireEvent.drop(zone, drag([pdf('Week 5.pdf')]));
    expect(within(dialog).queryByText(t('errors.lectureOneFile'))).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText(t('lectures.upload.name'))).toHaveValue('Week 5');
    // Chosen: its name shows in the zone, and describes the field.
    expect(within(zone).getByText('Week 5.pdf')).toBeInTheDocument();
    expect(input).toHaveAccessibleDescription(expect.stringContaining('Week 5.pdf 1 kB'));
    expect(within(zone).queryByText(t('lectures.upload.drop'))).not.toBeInTheDocument();
    // Another one takes its place; a refused one does not stay; and it can be taken away.
    fireEvent.drop(zone, drag([pdf('Week 6.pdf')]));
    expect(within(zone).getByText('Week 6.pdf')).toBeInTheDocument();
    fireEvent.drop(zone, drag([pdf('notes.txt')]));
    expect(within(dialog).getByText(t('errors.lectureFileType'))).toBeInTheDocument();
    expect(within(zone).getByText(t('lectures.upload.drop'))).toBeInTheDocument();
    const name = within(dialog).getByLabelText(t('lectures.upload.name'));
    expect(name).toHaveValue('');
    fireEvent.drop(zone, drag([pdf('Week 7.pdf')]));
    expect(name).toHaveValue('Week 7');
    await user.click(within(zone).getByRole('button', { name: t('lectures.upload.remove') }));
    expect(within(zone).getByText(t('lectures.upload.drop'))).toBeInTheDocument();
    expect(input).toHaveFocus();
    // The name that came from the file goes with it; one that was written stays.
    expect(name).toHaveValue('');
    await user.type(name, 'Mine');
    fireEvent.drop(zone, drag([pdf('Week 8.pdf')]));
    await user.click(within(zone).getByRole('button', { name: t('lectures.upload.remove') }));
    expect(name).toHaveValue('Mine');
    // The page behind does not open a second dialog.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
});
