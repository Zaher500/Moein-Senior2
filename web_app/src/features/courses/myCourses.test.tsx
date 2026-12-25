import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { signOut } from '../auth/session';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecturePreview, seedCourses, storedCourses } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { sortCourses } from './queries';
import './coursesChunk'; // loaded before the tests' clock starts (renderApp.tsx)

const t = i18n.t.bind(i18n);
const RAG_DOWN = { error: 'Could not remove lecture content from search. Try again.' };

async function openCourses() {
  const result = await renderApp('/courses', { token: makeToken() });
  return result;
}

/** The card (article) whose title link has this name. */
async function card(name: string) {
  const link = await screen.findByRole('link', { name });
  return link.closest('article') as HTMLElement;
}

/** Opens a card's "⋯" menu and picks an item. */
async function fromMenu(user: ReturnType<typeof userEvent.setup>, name: string, item: string) {
  await user.click(await screen.findByRole('button', { name: t('common.optionsFor', { name }) }));
  await user.click(screen.getByRole('menuitem', { name: item }));
}

describe('My courses: list', () => {
  it('shows the courses newest first, with teacher, lecture count, previews and links to the course', async () => {
    setPreferences({ lang: 'en' });
    const older = makeCourse({
      course_name: 'Databases',
      course_teacher: 'Dr. Khaled',
      created_at: '2026-12-01T09:00:00Z',
      lecture_count: 11,
      lectures: [
        makeLecturePreview({ lecture_name: 'Indexing', created_at: '2026-12-02T09:00:00Z' }),
        makeLecturePreview({ lecture_name: 'Transactions', created_at: '2026-12-05T09:00:00Z' }),
      ],
    });
    const newer = makeCourse({ course_name: 'Networks', created_at: '2026-12-10T09:00:00Z' });
    seedCourses([older, newer]);
    await openCourses();

    const titles = await screen.findAllByRole('heading', { level: 2 });
    expect(titles.map((h) => h.textContent)).toEqual(['Networks', 'Databases']);
    expect(screen.getByText('2 courses')).toBeInTheDocument();

    const databases = await card('Databases');
    // One link opens the course: the name's, stretched over the card. Edit and Delete are in "⋯";
    // nothing is nested in the link.
    const url = `/courses/${older.course_id}`;
    expect(within(databases).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([url]);
    expect(within(databases).getByRole('link', { name: 'Databases' }).className).toContain('after:inset-0');
    const menu = within(databases).getByRole('button', { name: t('common.optionsFor', { name: 'Databases' }) });
    expect(within(databases).getAllByRole('button')).toEqual([menu]);
    await userEvent.click(menu);
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([t('courses.card.edit'), t('courses.card.delete')]);
    expect(screen.getByRole('menuitem', { name: t('courses.card.delete') }).className).toContain('text-error');
    await userEvent.keyboard('{Escape}');
    expect(databases.querySelector('a a, a button, button a')).toBeNull();
    expect(within(databases).getByText('Dr. Khaled')).toBeInTheDocument();
    expect(within(databases).getByText('11 lectures')).toBeInTheDocument();
    // Previews newest first, plus how many are not shown.
    expect(within(databases).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Transactions', 'Indexing']);
    expect(within(databases).getByText('and 9 more')).toBeInTheDocument();

    // No lectures yet: "Upload lecture" opens the course with the upload dialog.
    const networks = await card('Networks');
    expect(within(networks).getByText(t('courses.card.noLectures'))).toBeInTheDocument();
    const upload = within(networks).getByRole('link', { name: t('courses.card.uploadLabel', { name: 'Networks' }) });
    expect(upload).toHaveAttribute('href', `/courses/${newer.course_id}`);
    expect(upload).toHaveTextContent(t('lectures.upload.action'));
  });

  it('uses Arabic plural forms', async () => {
    seedCourses([
      makeCourse({ course_name: 'أ', lecture_count: 1 }),
      makeCourse({ course_name: 'ب', lecture_count: 2 }),
      makeCourse({ course_name: 'ج', lecture_count: 3 }),
      makeCourse({ course_name: 'د', lecture_count: 11 }),
    ]);
    await openCourses();
    expect(await screen.findByText('محاضرة واحدة')).toBeInTheDocument();
    expect(screen.getByText('محاضرتان')).toBeInTheDocument();
    expect(screen.getByText('3 محاضرات')).toBeInTheDocument();
    expect(screen.getByText('11 محاضرة')).toBeInTheDocument();
    expect(screen.getByText('4 مقررات')).toBeInTheDocument();
  });

  it('shows a loading state, then the empty state with a way to add the first course', async () => {
    server.use(
      http.get('*/api/courses/', async () => {
        await delay(50);
        return HttpResponse.json({ count: 0, courses: [] });
      }),
    );
    await openCourses();
    const loading = await screen.findByText(t('courses.loading'));
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading.parentElement).toHaveAttribute('aria-busy', 'true');
    expect(await screen.findByRole('heading', { level: 2, name: t('courses.empty.title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('courses.empty.action') })).toBeInTheDocument();
    // Only the centre button: the toolbar one is hidden while there are no courses.
    expect(screen.queryByRole('button', { name: t('courses.add') })).not.toBeInTheDocument();
  });

  it('shows an error with a retry that recovers', async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get('*/api/courses/', () =>
        fail ? HttpResponse.json({ error: 'Cannot connect to service' }, { status: 503 }) : HttpResponse.json({ count: 1, courses: [makeCourse({ course_name: 'Physics' })] }),
      ),
    );
    await openCourses();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('courses.loadError'));
    expect(alert).toHaveTextContent(t('errors.serviceUnavailable'));

    fail = false;
    await user.click(within(alert).getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('link', { name: 'Physics' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('My courses: create', () => {
  it('validates, sends trimmed values, closes and shows the new course', async () => {
    const user = userEvent.setup();
    let body: unknown;
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/api/courses/create/')) body = await request.clone().json();
    });
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.empty.action') }));

    const dialog = screen.getByRole('dialog', { name: t('courses.form.createTitle') });
    const nameField = within(dialog).getByLabelText(t('courses.form.name'));
    expect(nameField).toHaveFocus();

    // Empty name: no request, an error under the field.
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.createSubmit') }));
    expect(nameField).toHaveAccessibleDescription(t('errors.required'));
    expect(body).toBeUndefined();

    await user.type(nameField, '  Software Engineering  ');
    await user.type(within(dialog).getByLabelText(new RegExp(t('courses.form.teacher'))), ' Dr. Mansour ');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.createSubmit') }));

    expect(await screen.findByRole('link', { name: 'Software Engineering' })).toBeInTheDocument();
    expect(body).toEqual({ course_name: 'Software Engineering', course_teacher: 'Dr. Mansour' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(t('courses.form.created', { name: 'Software Engineering' }))).toBeInTheDocument();
    server.events.removeAllListeners();
  });

  it('only the new card fades in; the cards that were already there do not', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    expect((await card('Maths')).parentElement).not.toHaveClass('item-enter');
    await user.click(screen.getByRole('button', { name: t('courses.add') }));
    await user.type(within(screen.getByRole('dialog')).getByLabelText(t('courses.form.name')), 'Physics');
    await user.click(screen.getByRole('button', { name: t('courses.form.createSubmit') }));
    expect((await card('Physics')).parentElement).toHaveClass('item-enter');
    expect((await card('Maths')).parentElement).not.toHaveClass('item-enter');
  });

  it('shows a server field error inside the dialog and keeps it open', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/courses/create/', () =>
        HttpResponse.json({ course_name: ['Ensure this field has no more than 200 characters.'] }, { status: 400 }),
      ),
    );
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.empty.action') }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(t('courses.form.name')), 'Maths');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.createSubmit') }));

    await waitFor(() =>
      expect(within(dialog).getByLabelText(t('courses.form.name'))).toHaveAccessibleDescription(t('errors.tooLong', { max: 200 })),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows a general error inside the dialog', async () => {
    const user = userEvent.setup();
    server.use(http.post('*/api/courses/create/', () => HttpResponse.json({ error: 'Cannot connect to service' }, { status: 503 })));
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.empty.action') }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(t('courses.form.name')), 'Maths');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.createSubmit') }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t('errors.serviceUnavailable'));
  });
});

describe('My courses: edit', () => {
  it('starts from the current values and saves the change', async () => {
    const user = userEvent.setup();
    const course = makeCourse({ course_name: 'Maths', course_teacher: 'Dr. A', lecture_count: 3 });
    seedCourses([course]);
    await openCourses();
    await fromMenu(user, 'Maths', t('courses.card.edit'));

    const dialog = screen.getByRole('dialog', { name: t('courses.form.editTitle') });
    const nameField = within(dialog).getByLabelText(t('courses.form.name'));
    expect(nameField).toHaveValue('Maths');
    await user.clear(nameField);
    await user.type(nameField, 'Calculus');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.editSubmit') }));

    expect(await screen.findByRole('link', { name: 'Calculus' })).toBeInTheDocument();
    expect(storedCourses()[0]).toMatchObject({ course_name: 'Calculus', course_teacher: 'Dr. A' });
    // The edit response says lecture_count 0; the card still shows the real count from the refetched list.
    expect(within(await card('Calculus')).getByText(t('courses.lectureCount', { count: 3 }))).toBeInTheDocument();
  });

  it('closes without a request when nothing changed', async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') calls += 1;
    });
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await fromMenu(user, 'Maths', t('courses.card.edit'));
    await user.click(screen.getByRole('button', { name: t('courses.form.editSubmit') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toBe(0);
    server.events.removeAllListeners();
  });

  it('a course deleted elsewhere: "no longer exists" inside the dialog', async () => {
    const user = userEvent.setup();
    const course = makeCourse({ course_name: 'Maths' });
    seedCourses([course]);
    server.use(http.put('*/api/courses/:id/edit/', () => HttpResponse.json({ error: 'Course not found' }, { status: 404 })));
    await openCourses();
    await fromMenu(user, 'Maths', t('courses.card.edit'));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(t('courses.form.name')), ' 2');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.editSubmit') }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t('errors.courseNotFound'));
  });
});

describe('My courses: delete (confirm, then undo, then what the server says)', () => {
  const undoButton = () => screen.queryByRole('button', { name: t('lectures.delete.undo') });
  const toastOf = (text: string) => screen.getByText(text).closest('[data-toast]') as HTMLElement;
  /** Course DELETEs seen by the server (they also go to the in-memory service). */
  function watchCourseDeletes() {
    const seen: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const match = request.method === 'DELETE' && request.url.match(/courses\/([^/]+)\/delete\/$/);
      if (match) seen.push(match[1]);
    });
    return seen;
  }
  async function deleteCard(user: ReturnType<typeof userEvent.setup>, name: string) {
    await fromMenu(user, name, t('courses.card.delete'));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
  }

  it('asks first; after confirming the card is hidden at once, focus goes to "Add course", and one toast offers Undo', async () => {
    const user = userEvent.setup();
    const deletes = watchCourseDeletes();
    seedCourses([makeCourse({ course_name: 'Maths' }), makeCourse({ course_name: 'Physics' })]);
    await openCourses();
    await fromMenu(user, 'Maths', t('courses.card.delete'));
    const dialog = screen.getByRole('alertdialog', { name: t('common.deleteTitle', { name: 'Maths' }) });
    expect(dialog).toHaveAccessibleDescription(t('courses.delete.body'));
    expect(within(dialog).getByRole('button', { name: t('common.cancel') })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: t('common.delete') }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Maths' })).not.toBeInTheDocument();
    expect(screen.getByText(t('courses.count', { count: 1 }))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: t('courses.add') })).toHaveFocus());
    const toast = toastOf(t('courses.delete.pending', { name: 'Maths' }));
    expect(within(toast).getByTestId('toast-countdown')).toBeInTheDocument();
    expect(within(toast).getByRole('button', { name: t('lectures.delete.undo') })).toBeInTheDocument();
    // Nothing is sent, and nothing says "deleted", during the window.
    await delay(30);
    expect(deletes).toEqual([]);
    expect(screen.queryByText(t('courses.delete.done', { name: 'Maths' }))).not.toBeInTheDocument();
    expect(storedCourses()).toHaveLength(2);
  });

  it('Undo brings the card back (focus on it) and deletes nothing', async () => {
    const user = userEvent.setup();
    const deletes = watchCourseDeletes();
    seedCourses([makeCourse({ course_name: 'Maths' }), makeCourse({ course_name: 'Physics' })]);
    await openCourses();
    await deleteCard(user, 'Maths');
    await user.click(undoButton()!);
    expect(screen.getByRole('link', { name: 'Maths' })).toBeInTheDocument();
    expect(screen.getByText(t('courses.count', { count: 2 }))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Maths' })).toHaveFocus());
    await delay(30);
    expect(deletes).toEqual([]);
  });

  it('closing the toast sends the DELETE; "deleted" only after the server confirms', async () => {
    const user = userEvent.setup();
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.delete('*/api/courses/:id/delete/', async () => {
        await answered;
        return undefined; // then the in-memory service deletes it
      }),
    );
    seedCourses([makeCourse({ course_name: 'Maths' }), makeCourse({ course_name: 'Physics' })]);
    await openCourses();
    await deleteCard(user, 'Maths');
    await user.click(screen.getByRole('button', { name: t('common.dismiss') }));
    // On its way: the card stays hidden, and nothing says "deleted" yet.
    await delay(30);
    expect(screen.queryByText(t('courses.delete.done', { name: 'Maths' }))).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Maths' })).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(storedCourses().map((c) => c.course_name)).toEqual(['Physics']));
    expect(screen.queryByRole('link', { name: 'Maths' })).not.toBeInTheDocument();
  });

  it('deleting the last course moves focus to the empty-state button', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await deleteCard(user, 'Maths');
    await waitFor(() => expect(screen.getByRole('button', { name: t('courses.empty.action') })).toHaveFocus());
    expect(screen.queryByRole('button', { name: t('courses.add') })).not.toBeInTheDocument();
  });

  it('503 from RAG: the toast says it failed, with Retry; the card comes back; Retry deletes it', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    let ragDown = true;
    server.use(http.delete('*/api/courses/:id/delete/', () => (ragDown ? HttpResponse.json(RAG_DOWN, { status: 503 }) : undefined)));
    await openCourses();
    await deleteCard(user, 'Maths');
    await user.click(screen.getByRole('button', { name: t('common.dismiss') })); // "delete now"
    const failed = t('courses.delete.failed', { name: 'Maths' });
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.getByText(failed).closest('[aria-live]')).toHaveAttribute('aria-live', 'assertive');
    expect(await screen.findByRole('link', { name: 'Maths' })).toBeInTheDocument();
    expect(storedCourses()).toHaveLength(1);

    ragDown = false;
    await user.click(within(toastOf(failed)).getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText(t('courses.delete.done', { name: 'Maths' }))).toBeInTheDocument();
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(1); // the same toast, changed in place
    await waitFor(() => expect(storedCourses()).toHaveLength(0));
    expect(await screen.findByRole('heading', { level: 2, name: t('courses.empty.title') })).toBeInTheDocument();
  });

  it('a 404 (already deleted, e.g. in another tab) counts as done', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    server.use(
      http.delete('*/api/courses/:id/delete/', () => {
        seedCourses([]); // deleted in the other tab
        return HttpResponse.json({ error: 'Course not found' }, { status: 404 });
      }),
    );
    await openCourses();
    await deleteCard(user, 'Maths');
    await user.click(screen.getByRole('button', { name: t('common.dismiss') }));
    await delay(50);
    // Closed with its X, so no "deleted" toast; no error either, and the card stays gone.
    expect(screen.queryByText(t('courses.delete.failed', { name: 'Maths' }))).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Maths' })).not.toBeInTheDocument();
  });

  it('ending the session during the window cancels it', async () => {
    const user = userEvent.setup();
    const deletes = watchCourseDeletes();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await deleteCard(user, 'Maths');
    act(() => signOut());
    expect(undoButton()).not.toBeInTheDocument();
    await delay(30);
    expect(deletes).toEqual([]);
    expect(storedCourses()).toHaveLength(1);
  });

  it('Cancel closes without deleting', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await fromMenu(user, 'Maths', t('courses.card.delete'));
    await user.click(screen.getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-toast]')).toHaveLength(0);
    expect(storedCourses()).toHaveLength(1);
  });
});

describe('sortCourses', () => {
  it('sorts courses and their previews newest first without mutating the cache', () => {
    const a = makeCourse({ created_at: '2026-01-01T00:00:00Z', lectures: [] });
    const b = makeCourse({ created_at: '2026-02-01T00:00:00Z', lectures: [] });
    const data = { courses: [a, b] };
    expect(sortCourses(data).map((c) => c.course_id)).toEqual([b.course_id, a.course_id]);
    expect(data.courses).toEqual([a, b]);
  });
});

describe('My courses: a course with no lectures', () => {
  it('"Upload lecture" opens the course with the upload dialog, once (going back and forward does not reopen it)', async () => {
    setPreferences({ lang: 'en' });
    const user = userEvent.setup();
    const course = makeCourse({ course_name: 'Networks' });
    seedCourses([course]);
    const { router } = await openCourses();
    await user.click(await screen.findByRole('link', { name: t('courses.card.uploadLabel', { name: 'Networks' }) }));
    expect(await screen.findByRole('dialog', { name: t('lectures.upload.title') })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/courses/${course.course_id}`);
    await waitFor(() => expect(router.state.location.state).toBeNull());

    await user.click(screen.getByRole('button', { name: t('common.cancel') }));
    await router.navigate(-1);
    await screen.findByRole('link', { name: 'Networks' });
    await router.navigate(1);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/courses/${course.course_id}`));
    expect(await screen.findByText(t('lectures.empty.title'))).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
