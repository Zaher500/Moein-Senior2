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
    expect(within(rowOf('Indexing')).getByText('Uploaded Dec 2, 2026')).toBeInTheDocument();
    // Failed lectures can be opened too.
    expect(screen.getByRole('link', { name: 'Transactions' })).toHaveAttribute('href', expect.stringMatching(/\/courses\/.+\/lectures\/.+/));
    expect(screen.getByRole('link', { name: t('course.back') })).toHaveAttribute('href', '/courses');
  });

  it('every row, whatever its status, opens with its name and with "Open" (first action); hints only for Failed', async () => {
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
      const row = rowOf(lecture.lecture_name);
      const href = `/courses/${course.course_id}/lectures/${lecture.lecture_id}`;
      const openLink = within(row).getByRole('link', { name: t('lectures.openLabel', { name: lecture.lecture_name }) });
      expect(openLink).toHaveTextContent(t('lectures.open'));
      expect(openLink).toHaveAttribute('href', href);
      expect(within(row).getByRole('link', { name: lecture.lecture_name })).toHaveAttribute('href', href);
      // "Open" comes before Rename and Delete.
      const actions = [openLink, ...within(row).getAllByRole('button')].filter((el) => el.closest('div') === openLink.closest('div'));
      expect(actions[0]).toBe(openLink);
    }
    expect(within(rowOf('Transactions')).getByText(t('lectures.hint.failed'))).toBeInTheDocument();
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
    expect(screen.getAllByRole('button', { name: t('lectures.upload.action') })).toHaveLength(1);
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

  it('after deleting the course, goes to My courses; its pending lecture deletes are not sent', async () => {
    const user = userEvent.setup();
    const deletes = watchLectureDeletes();
    const { course } = seed([{ lecture_name: 'Indexing' }]);
    const { router } = await openCourse(course.course_id);
    await user.click(await screen.findByRole('button', { name: t('lectures.deleteLabel', { name: 'Indexing' }) }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    await user.click(screen.getByRole('button', { name: t('courses.card.deleteLabel', { name: 'Databases' }) }));
    await user.click(screen.getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/courses'));
    expect(storedCourses()).toHaveLength(0);
    expect(deletes).toEqual([]);
    // Its undo toast was closed with it.
    expect(screen.queryByRole('button', { name: t('lectures.delete.undo') })).not.toBeInTheDocument();
  });
});

describe('Course page: rename', () => {
  async function openRename(lectureName: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('lectures.renameLabel', { name: lectureName }) }));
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
    await user.click(await screen.findByRole('button', { name: t('lectures.upload.action') }));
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

  it('Cancel during the upload aborts it and closes', async () => {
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
    await user.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Nothing reached the server yet: no "may still be saved" message.
    expect(screen.queryByText(t('lectures.upload.cancelledAfterSend', { name: 'Week 3 - Trees' }))).not.toBeInTheDocument();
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
    expect(within(row).getByText('Taking longer than usual')).toBeInTheDocument();
    expect(within(row).getByText(t('lectures.hint.slow'))).toBeInTheDocument();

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
    await user.click(await screen.findByRole('button', { name: t('lectures.deleteLabel', { name }) }));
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
    await user.click(await screen.findByRole('button', { name: t('lectures.deleteLabel', { name: 'Indexing' }) }));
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
    expect(error.closest('[aria-live]')).toHaveAttribute('aria-live', 'assertive');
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
    await userEvent.click(await screen.findByRole('button', { name: t('lectures.upload.action') }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
