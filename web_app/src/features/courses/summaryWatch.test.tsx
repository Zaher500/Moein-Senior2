import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecture, seedCourses, seedLectures, setStoredStatus, setStoredSummary, storedLectures } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import '../../shared/ui/Markdown'; // loaded before the tests' clock starts (renderApp.tsx)
import { setPreferences } from '../../theme/preferences';
import type { CourseLecture, LectureStatus } from './api';
import { READY_BATCH_MS } from './lectureWatch';
import './coursesChunk';

// "Summary ready" while the student is on the courses pages (stage 2B): a toast on the other
// courses pages, a soft reveal (no toast) on the lecture's own page, only for changes seen on
// this visit.

const t = i18n.t.bind(i18n);
const WAIT = { timeout: READY_BATCH_MS + 2_000 };

beforeEach(() => setPreferences({ lang: 'en' }));

function seed(lectures: Array<Partial<CourseLecture>>) {
  const course = makeCourse({ course_name: 'Databases' });
  const other = makeCourse({ course_name: 'Networks' });
  seedCourses([course, other]);
  const list = lectures.map((overrides) => makeLecture(course, { summary_status: 'PROCESSING', created_at: new Date().toISOString(), ...overrides }));
  seedLectures(list);
  for (const l of list) setStoredSummary(l.lecture_id, 'Summary text.');
  return { course, other, lectures: list };
}

/** The next check of each of these lectures finds it finished (GET /api/lectures/<id>/). */
function finishOnCheck(ids: string[], status: LectureStatus = 'READY') {
  const left = new Set(ids);
  server.use(
    http.get('*/api/lectures/:lectureId/', ({ params }) => {
      const id = String(params.lectureId);
      if (left.delete(id)) setStoredStatus(id, status);
      return undefined;
    }),
  );
}

const open = (path: string) => renderApp(path, { token: makeToken() });
const lectureUrl = (l: CourseLecture) => `/courses/${l.course_id}/lectures/${l.lecture_id}`;
const toasts = () => [...document.querySelectorAll<HTMLElement>('[data-toast]')];
const progress = () => screen.queryByRole('list', { name: t('lecture.progress.label') });
/** Lets the batching window pass (a toast would be shown by then). */
const afterBatch = () => act(() => new Promise((resolve) => setTimeout(resolve, READY_BATCH_MS + 300)));

describe('Summary ready: toast on the other courses pages', () => {
  it('course page: one summary ready → "The summary of X is ready" with "Read it", which opens the lecture', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    finishOnCheck([lectures[0].lecture_id]);
    const { router } = await open(`/courses/${lectures[0].course_id}`);
    const message = await screen.findByText(t('lectures.readyToast.one', { name: 'Joins' }), undefined, WAIT);
    const toast = message.closest('[data-toast]') as HTMLElement;
    // A button like "Undo" (filled, with its icon), not a text link.
    const read = within(toast).getByRole('button', { name: t('lectures.readyToast.read') });
    expect(read.querySelector('svg')).not.toBeNull();
    expect(read.className).toContain('bg-primary');
    await userEvent.click(read);
    await waitFor(() => expect(router.state.location.pathname).toBe(lectureUrl(lectures[0])));
  });

  it('several ready together → one toast "3 summaries are ready" (no "Show them" on their own course page)', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }, { lecture_name: 'Indexes' }, { lecture_name: 'Views' }]);
    finishOnCheck(lectures.map((l) => l.lecture_id));
    await open(`/courses/${lectures[0].course_id}`);
    const message = await screen.findByText(t('lectures.readyToast.many', { count: 3 }), undefined, WAIT);
    expect(toasts()).toHaveLength(1);
    expect(within(message.closest('[data-toast]') as HTMLElement).queryByRole('button', { name: t('lectures.readyToast.show') })).not.toBeInTheDocument();
  });

  it('My courses: lectures seen processing on their course page stay watched; "Show them" opens that course', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }, { lecture_name: 'Indexes' }]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    // The checks wait until the student is on My courses.
    server.use(
      http.get('*/api/lectures/:lectureId/', async ({ params }) => {
        await gate;
        setStoredStatus(String(params.lectureId), 'READY');
        return undefined;
      }),
    );
    const { router } = await open(`/courses/${lectures[0].course_id}`);
    await screen.findByRole('link', { name: 'Joins' });
    await act(() => router.navigate('/courses'));
    await screen.findByRole('link', { name: 'Databases' });
    release();
    const message = await screen.findByText(t('lectures.readyToast.many', { count: 2 }), undefined, WAIT);
    await userEvent.click(within(message.closest('[data-toast]') as HTMLElement).getByRole('button', { name: t('lectures.readyToast.show') }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/courses/${lectures[0].course_id}`));
  });

  it('found in different rounds (checks are seconds apart): the open toast takes in the next one, no second toast', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { lectures } = seed([{ lecture_name: 'Joins' }, { lecture_name: 'Indexes' }]);
    finishOnCheck([lectures[0].lecture_id]);
    await open(`/courses/${lectures[0].course_id}`);
    await act(() => vi.advanceTimersByTimeAsync(READY_BATCH_MS + 100));
    expect(await screen.findByText(t('lectures.readyToast.one', { name: 'Joins' }))).toBeInTheDocument();
    // The next round (5 s later for a lecture this young) finds the second one.
    finishOnCheck([lectures[1].lecture_id]);
    await act(() => vi.advanceTimersByTimeAsync(5_000 + READY_BATCH_MS + 100));
    expect(await screen.findByText(t('lectures.readyToast.many', { count: 2 }))).toBeInTheDocument();
    expect(toasts()).toHaveLength(1);
  });

  it('a lecture already ready when the page opened never shows a toast (only changes seen on this visit)', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY' }]);
    await open(`/courses/${lectures[0].course_id}`);
    await screen.findByRole('link', { name: 'Joins' });
    await afterBatch();
    expect(toasts()).toHaveLength(0);
  });

  it('a failure is no "ready" toast', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    finishOnCheck([lectures[0].lecture_id], 'FAILED');
    await open(`/courses/${lectures[0].course_id}`);
    await screen.findByText(t('lectures.announce.failed', { name: 'Joins' }));
    await afterBatch();
    expect(toasts()).toHaveLength(0);
  });

  it('phones: waits while an Undo toast runs (one toast at a time), then shows it', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('40rem'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    const user = userEvent.setup();
    const { lectures } = seed([{ lecture_name: 'Joins' }, { lecture_name: 'Old notes', summary_status: 'READY' }]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get('*/api/lectures/:lectureId/', async ({ params }) => {
        await gate;
        setStoredStatus(String(params.lectureId), 'READY');
        return undefined;
      }),
    );
    await open(`/courses/${lectures[0].course_id}`);
    await user.click(await screen.findByRole('button', { name: t('common.optionsFor', { name: 'Old notes' }) }));
    await user.click(screen.getByRole('menuitem', { name: t('courses.card.delete') }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    await screen.findByText(t('lectures.delete.pending', { name: 'Old notes' }));
    release();
    await screen.findByText(t('lectures.announce.ready', { name: 'Joins' }));
    await afterBatch();
    expect(screen.queryByText(t('lectures.readyToast.one', { name: 'Joins' }))).not.toBeInTheDocument();
    expect(screen.getByText(t('lectures.delete.pending', { name: 'Old notes' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('lectures.delete.undo') }));
    expect(await screen.findByText(t('lectures.readyToast.one', { name: 'Joins' }))).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('Summary ready: on the lecture page itself', () => {
  it('the steps: uploaded (done), preparing (current, how long ago), ready (not yet); no percentage', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', created_at: new Date(Date.now() - 2 * 60_000).toISOString() }]);
    server.use(http.get('*/api/lectures/:lectureId/', () => new Promise(() => {})));
    await open(lectureUrl(lectures[0]));
    await screen.findByRole('heading', { level: 2, name: 'Joins' });
    const steps = within(progress()!).getAllByRole('listitem');
    expect(steps.map((s) => s.textContent)).toEqual([
      `${t('lecture.progress.uploaded')} (${t('lecture.progress.state.done')})`,
      `${t('lecture.progress.preparing')} (${t('lecture.progress.state.current')})${t('lecture.progress.since.minutes', { count: 2 })}`,
      `${t('lecture.progress.ready')} (${t('lecture.progress.state.todo')})`,
    ]);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('ready while open: the last step turns done and the summary is revealed under it, with no toast', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get('*/api/lectures/:lectureId/', async ({ params }) => {
        await gate;
        setStoredStatus(String(params.lectureId), 'READY');
        return undefined;
      }),
    );
    await open(lectureUrl(lectures[0]));
    expect(await screen.findByRole('list', { name: t('lecture.progress.label') })).toBeInTheDocument();
    release();
    const summary = await screen.findByText('Summary text.', undefined, WAIT);
    expect(summary.closest('.summary-reveal')).not.toBeNull();
    const steps = within(progress()!).getAllByRole('listitem');
    expect(steps.every((s) => s.textContent?.includes(t('lecture.progress.state.done')))).toBe(true);
    // A finished step reads as finished.
    expect(steps[1]).toHaveTextContent(t('lecture.progress.prepared'));
    expect(steps[1]).not.toHaveTextContent(t('lecture.progress.preparing'));
    await afterBatch();
    expect(toasts()).toHaveLength(0);
  });

  it('a summary already ready on arrival: no steps and no reveal', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY' }]);
    await open(lectureUrl(lectures[0]));
    const summary = await screen.findByText('Summary text.');
    expect(summary.closest('.summary-reveal')).toBeNull();
    expect(progress()).toBeNull();
  });

  it('late (10 min): the notice in the preparing step; the next automatic check still reveals the summary, without a toast', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { lectures } = seed([{ lecture_name: 'Joins', created_at: new Date(Date.now() - 12 * 60_000).toISOString() }]);
    await open(lectureUrl(lectures[0]));
    const notice = await within(await screen.findByRole('list', { name: t('lecture.progress.label') })).findByText(t('lectures.hint.slow'));
    finishOnCheck([lectures[0].lecture_id]);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByText('Summary text.')).toBeInTheDocument();
    expect(notice).not.toBeInTheDocument();
    expect(within(progress()!).getAllByRole('listitem')[1]).toHaveTextContent(t('lecture.progress.prepared'));
    await act(() => vi.advanceTimersByTimeAsync(READY_BATCH_MS + 300));
    expect(toasts()).toHaveLength(0); // its own page reveals it instead
  });

  it('late: a short chip ("Delayed") and the sentence once, in the preparing step, with "Check again" (checks at once) and "Upload again"', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', created_at: new Date(Date.now() - 3 * 3_600_000).toISOString() }]);
    let checks = 0;
    server.use(
      http.get('*/api/lectures/:lectureId/', () => {
        checks += 1;
        return undefined;
      }),
    );
    await open(lectureUrl(lectures[0]));
    const preparing = await within(await screen.findByRole('list', { name: t('lecture.progress.label') })).findByText(t('lectures.hint.slow'));
    const step = preparing.closest('li') as HTMLElement;
    expect(screen.getAllByText(t('lectures.status.stuck'))).toHaveLength(1); // the status chip only
    expect(t('lectures.status.stuck')).toBe('Delayed');
    expect(screen.getAllByText(/longer than usual/)).toHaveLength(1); // the notice only
    expect(t('lectures.hint.slow')).toBe('The summary is taking longer than usual. Wait a little, or upload the lecture again.');
    expect(i18n.t('lectures.hint.slow', { lng: 'ar' })).toBe('تأخّر الملخص أكثر من المعتاد. انتظر قليلاً أو ارفع المحاضرة من جديد.');
    expect(within(step).getByRole('button', { name: t('lectures.replace.action') })).toBeInTheDocument();
    expect(within(step).getByText(t('lecture.progress.since.hours', { count: 3 }))).toBeInTheDocument();
    finishOnCheck([lectures[0].lecture_id]);
    const before = checks;
    await userEvent.click(within(step).getByRole('button', { name: t('lectures.checkAgain') }));
    await waitFor(() => expect(checks).toBe(before + 1));
    expect(await screen.findByText('Summary text.')).toBeInTheDocument();
  });

  it('"Couldn\'t check" also sits in the preparing step, with "Check again"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    server.use(http.get('*/api/lectures/:lectureId/', () => HttpResponse.json({ error: 'down' }, { status: 503 })));
    await open(lectureUrl(lectures[0]));
    await screen.findByRole('heading', { level: 2, name: 'Joins' });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    const text = await within(progress()!).findByText(t('lecture.summary.checkFailed'));
    expect(within(text.closest('li') as HTMLElement).getByRole('button', { name: t('lectures.checkAgain') })).toBeInTheDocument();
  });
});

describe('Lecture page: failed, then "Upload again"', () => {
  it('uploads the new file, deletes the failed lecture and opens the new one in its place', async () => {
    const user = userEvent.setup();
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'FAILED' }]);
    const { router } = await open(lectureUrl(lectures[0]));
    await user.click(await screen.findByRole('button', { name: t('lectures.replace.action') }));
    const dialog = screen.getByRole('dialog', { name: t('lectures.replace.action') });
    await user.upload(within(dialog).getByLabelText(t('lectures.upload.file')), new File(['%PDF-1.4'], 'joins.pdf', { type: 'application/pdf' }));
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.submit') }));
    await waitFor(() => expect(router.state.location.pathname).not.toBe(lectureUrl(lectures[0])), { timeout: 5_000 });
    const fresh = storedLectures().find((l) => l.lecture_id !== lectures[0].lecture_id)!;
    expect(router.state.location.pathname).toBe(lectureUrl(fresh));
    expect(await screen.findByRole('heading', { level: 2, name: 'Joins' })).toBeInTheDocument();
    await waitFor(() => expect(storedLectures().map((l) => l.lecture_id)).toEqual([fresh.lecture_id]));
    expect(screen.getByText(t('lectures.upload.done', { name: 'Joins' }))).toBeInTheDocument();
  });
});

describe('Lecture page: late, then "Upload again"', () => {
  it('the same replacement: no "failed" words in the dialog; the old lecture goes after the upload and the new one opens', async () => {
    const user = userEvent.setup();
    const { lectures } = seed([{ lecture_name: 'Joins', created_at: new Date(Date.now() - 15 * 60_000).toISOString() }]);
    const deletes: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'DELETE') deletes.push(request.url);
    });
    const { router } = await open(lectureUrl(lectures[0]));
    const step = (await within(await screen.findByRole('list', { name: t('lecture.progress.label') })).findByText(t('lectures.hint.slow'))).closest('li') as HTMLElement;
    await user.click(within(step).getByRole('button', { name: t('lectures.replace.action') }));
    const dialog = screen.getByRole('dialog', { name: t('lectures.replace.action') });
    expect(dialog).toHaveAccessibleDescription(t('lectures.replace.body'));
    expect(within(dialog).queryByText(t('lecture.failed.title'))).not.toBeInTheDocument();
    expect(within(dialog).queryByText(t('lecture.failed.body'))).not.toBeInTheDocument();
    await user.upload(within(dialog).getByLabelText(t('lectures.upload.file')), new File(['%PDF-1.4'], 'joins.pdf', { type: 'application/pdf' }));
    expect(deletes).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.submit') }));
    await waitFor(() => expect(router.state.location.pathname).not.toBe(lectureUrl(lectures[0])), { timeout: 5_000 });
    const fresh = storedLectures().find((l) => l.lecture_id !== lectures[0].lecture_id)!;
    expect(router.state.location.pathname).toBe(lectureUrl(fresh));
    await waitFor(() => expect(storedLectures().map((l) => l.lecture_id)).toEqual([fresh.lecture_id]));
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain(lectures[0].lecture_id);
  });

  it('the upload fails: the dialog says why and the late lecture stays', async () => {
    const user = userEvent.setup();
    const { lectures } = seed([{ lecture_name: 'Joins', created_at: new Date(Date.now() - 15 * 60_000).toISOString() }]);
    server.use(http.post('*/api/courses/:courseId/lectures/upload/', () => HttpResponse.json({ error: 'Only PDF, Word, and PowerPoint files are allowed' }, { status: 400 })));
    const { router } = await open(lectureUrl(lectures[0]));
    const step = (await within(await screen.findByRole('list', { name: t('lecture.progress.label') })).findByText(t('lectures.hint.slow'))).closest('li') as HTMLElement;
    await user.click(within(step).getByRole('button', { name: t('lectures.replace.action') }));
    const dialog = screen.getByRole('dialog', { name: t('lectures.replace.action') });
    await user.upload(within(dialog).getByLabelText(t('lectures.upload.file')), new File(['%PDF-1.4'], 'joins.pdf', { type: 'application/pdf' }));
    await user.click(within(dialog).getByRole('button', { name: t('lectures.upload.submit') }));
    expect(await within(dialog).findByText(t('errors.lectureFileType'))).toBeInTheDocument();
    expect(storedLectures().map((l) => [l.lecture_id, l.summary_status])).toEqual([[lectures[0].lecture_id, 'PROCESSING']]);
    expect(router.state.location.pathname).toBe(lectureUrl(lectures[0]));
  });
});

describe('Lecture page: layout', () => {
  it('the quiet "Ready" chip has no padding (its icon lines up with the text); the filled ones keep theirs', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY' }, { lecture_name: 'Indexes', summary_status: 'FAILED' }]);
    const { router } = await open(lectureUrl(lectures[0]));
    const ready = (await screen.findByText(t('lectures.status.ready'))).closest('span') as HTMLElement;
    expect(ready.className).not.toMatch(/\bpx-/);
    await act(() => router.navigate(lectureUrl(lectures[1])));
    const failed = (await screen.findByText(t('lectures.status.failed'))).closest('span') as HTMLElement;
    expect(failed.className).toMatch(/\bpx-2\.5\b/);
  });

  it('failed: one sentence, with no "open the original below"', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'FAILED' }]);
    await open(lectureUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.failed.body'))).toBeInTheDocument();
    expect(t('lecture.failed.body')).toBe('Upload the file again to replace this one.');
    expect(i18n.t('lecture.failed.body', { lng: 'ar' })).toBe('ارفع الملف من جديد ليحل محل هذا الملف.');
  });

  it('Rename and Delete are in "⋯" (no buttons in the header)', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY' }]);
    await open(lectureUrl(lectures[0]));
    await screen.findByRole('heading', { level: 3, name: t('lecture.summary.title') });
    expect(screen.queryByRole('button', { name: t('lectures.rename.action') })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('common.optionsFor', { name: 'Joins' }) }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([t('lectures.rename.action'), t('courses.card.delete')]);
  });
});
