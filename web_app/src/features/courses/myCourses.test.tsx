import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecturePreview, seedCourses, storedCourses } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { sortCourses } from './queries';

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
    // The name and "Open course" (the first action) both open the course; the card itself is not a link.
    const url = `/courses/${older.course_id}`;
    expect(within(databases).getByRole('link', { name: 'Databases' })).toHaveAttribute('href', url);
    const actions = within(databases).getAllByRole('link').concat(within(databases).getAllByRole('button'));
    expect(actions.map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual([
      'Databases',
      'Open course Databases',
      'Edit Databases',
      'Delete Databases',
    ]);
    const open = within(databases).getByRole('link', { name: 'Open course Databases' });
    expect(open).toHaveAttribute('href', url);
    expect(open).toHaveTextContent('Open course');
    // DOM order inside the actions row: Open, Edit, Delete.
    expect(Array.from(open.parentElement!.children).map((el) => el.textContent)).toEqual(['Open course', 'Edit', 'Delete']);
    expect(databases.querySelector('a a, a button, button a')).toBeNull();
    expect(within(databases).getByText('Dr. Khaled')).toBeInTheDocument();
    expect(within(databases).getByText('11 lectures')).toBeInTheDocument();
    // Previews newest first, plus how many are not shown.
    expect(within(databases).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Transactions', 'Indexing']);
    expect(within(databases).getByText('and 9 more')).toBeInTheDocument();

    const networks = await card('Networks');
    expect(within(networks).getByText('No lectures')).toBeInTheDocument();
    expect(within(networks).getByText(t('courses.card.noLectures'))).toBeInTheDocument();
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
    const course = makeCourse({ course_name: 'Maths', course_teacher: 'Dr. A' });
    seedCourses([course]);
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.editLabel', { name: 'Maths' }) }));

    const dialog = screen.getByRole('dialog', { name: t('courses.form.editTitle') });
    const nameField = within(dialog).getByLabelText(t('courses.form.name'));
    expect(nameField).toHaveValue('Maths');
    await user.clear(nameField);
    await user.type(nameField, 'Calculus');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.editSubmit') }));

    expect(await screen.findByRole('link', { name: 'Calculus' })).toBeInTheDocument();
    expect(storedCourses()[0]).toMatchObject({ course_name: 'Calculus', course_teacher: 'Dr. A' });
    // The edit response says lecture_count 0; the card still shows the real count from the refetched list.
    expect(within(await card('Calculus')).getByText(t('courses.lectureCount', { count: 0 }))).toBeInTheDocument();
  });

  it('closes without a request when nothing changed', async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') calls += 1;
    });
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.editLabel', { name: 'Maths' }) }));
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
    await user.click(await screen.findByRole('button', { name: t('courses.card.editLabel', { name: 'Maths' }) }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(t('courses.form.name')), ' 2');
    await user.click(within(dialog).getByRole('button', { name: t('courses.form.editSubmit') }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(t('errors.courseNotFound'));
  });
});

describe('My courses: delete', () => {
  it('confirms, deletes, removes the card and moves focus to "Add course"', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' }), makeCourse({ course_name: 'Physics' })]);
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Maths' }) }));

    const dialog = screen.getByRole('alertdialog', { name: t('common.deleteTitle', { name: 'Maths' }) });
    expect(dialog).toHaveAccessibleDescription(t('courses.delete.body'));
    expect(within(dialog).getByRole('button', { name: t('common.cancel') })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: t('common.delete') }));

    await waitFor(() => expect(screen.queryByRole('link', { name: 'Maths' })).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText(t('courses.delete.done', { name: 'Maths' }))).toBeInTheDocument();
    expect(storedCourses().map((c) => c.course_name)).toEqual(['Physics']);
    await waitFor(() => expect(screen.getByRole('button', { name: t('courses.add') })).toHaveFocus());
  });

  it('deleting the last course moves focus to the empty-state button', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Maths' }) }));
    await user.click(screen.getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(screen.getByRole('button', { name: t('courses.empty.action') })).toHaveFocus());
    expect(screen.queryByRole('button', { name: t('courses.add') })).not.toBeInTheDocument();
  });

  it('503 from RAG: nothing deleted, the message shows inside the dialog, "Try again" succeeds', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    let ragDown = true;
    server.use(
      http.delete('*/api/courses/:id/delete/', async () => {
        await delay(20);
        if (ragDown) return HttpResponse.json(RAG_DOWN, { status: 503 });
        return undefined; // fall through to the in-memory service
      }),
    );
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Maths' }) }));
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('common.delete') }));

    // While the request runs the dialog cannot be dismissed.
    expect(within(dialog).getByRole('button', { name: t('common.cancel') })).toBeDisabled();
    const escape = new Event('cancel', { cancelable: true });
    fireEvent(dialog, escape);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(t('errors.deleteSearchUnavailable'));
    expect(storedCourses()).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Maths' })).toBeInTheDocument();

    ragDown = false;
    await user.click(within(dialog).getByRole('button', { name: t('common.retry') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(storedCourses()).toHaveLength(0);
    expect(await screen.findByRole('heading', { level: 2, name: t('courses.empty.title') })).toBeInTheDocument();
  });

  it('a 404 (already deleted, e.g. after a timeout) counts as done', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    server.use(http.delete('*/api/courses/:id/delete/', () => HttpResponse.json({ error: 'Course not found' }, { status: 404 })));
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Maths' }) }));
    await user.click(screen.getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByText(t('courses.delete.done', { name: 'Maths' }))).toBeInTheDocument();
  });

  it('Cancel closes without deleting', async () => {
    const user = userEvent.setup();
    seedCourses([makeCourse({ course_name: 'Maths' })]);
    await openCourses();
    await user.click(await screen.findByRole('button', { name: t('courses.card.deleteLabel', { name: 'Maths' }) }));
    await user.click(screen.getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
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
