import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay } from 'msw';
import { HttpResponse, http } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecture, seedCourses, seedLectures, setStoredSummary, storedLectures } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import '../../shared/ui/Markdown'; // loaded before the tests' clock starts (renderApp.tsx)
import { setPreferences } from '../../theme/preferences';
import type { CourseLecture } from './api';
import { pendingDeletes } from './pendingDeletes';
import { SUMMARY_WAIT_MS } from './SummaryPanel';
import './coursesChunk';

// pdf.js cannot run in jsdom: a fake document records what the page asks of it.
const pdf = vi.hoisted(() => ({
  opened: 0,
  destroyed: 0,
  rendered: [] as Array<{ page: number; width: number; height?: number }>,
  fail: false,
  numPages: 3,
  /** How the thumbnail's page draw (120 px wide) ends: at once, never (until released), or failed. */
  thumbnailDraw: 'ok' as 'ok' | 'held' | 'fail',
  releaseThumbnail: () => {},
}));
vi.mock('./pdfDocument', () => ({
  openPdf: () => {
    pdf.opened += 1;
    return {
      promise: pdf.fail
        ? Promise.reject(new Error('Invalid PDF structure.'))
        : Promise.resolve({
            numPages: pdf.numPages,
            renderPage: (page: number, _canvas: HTMLCanvasElement, box: { width: number; height?: number }) => {
              pdf.rendered.push({ page, ...box });
              if (box.width !== 120 || pdf.thumbnailDraw === 'ok') return { promise: Promise.resolve(), cancel: () => {} };
              if (pdf.thumbnailDraw === 'fail') return { promise: Promise.reject(new Error('Bad XRef entry')), cancel: () => {} };
              return { promise: new Promise<void>((resolve) => (pdf.releaseThumbnail = resolve)), cancel: () => {} };
            },
          }),
      destroy: async () => {
        pdf.destroyed += 1;
      },
    };
  },
}));

const t = i18n.t.bind(i18n);

// Downloads: record what would be saved; object URLs are fake.
const saved: Array<{ name: string; url: string }> = [];
const revoked: string[] = [];
let urlCount = 0;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  Object.assign(pdf, { opened: 0, destroyed: 0, rendered: [], fail: false, numPages: 3, thumbnailDraw: 'ok', releaseThumbnail: () => {} });
  saved.length = 0;
  revoked.length = 0;
  Object.assign(URL, {
    createObjectURL: () => `blob:test/${++urlCount}`,
    revokeObjectURL: (url: string) => revoked.push(url),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) saved.push({ name: this.download, url: this.href });
  });
  // jsdom has no layout or ResizeObserver: the viewer is 600 px wide.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function seed(lectures: Array<Partial<CourseLecture>>) {
  const course = makeCourse({ course_name: 'Databases' });
  const other = makeCourse({ course_name: 'Networks' });
  seedCourses([course, other]);
  const list = lectures.map((overrides) => makeLecture(course, overrides));
  seedLectures(list);
  return { course, other, lectures: list };
}

const pageUrl = (l: Pick<CourseLecture, 'course_id' | 'lecture_id'>) => `/courses/${l.course_id}/lectures/${l.lecture_id}`;
const open = (path: string) => renderApp(path, { token: makeToken() });

/** Requests the page made, as "METHOD /path". */
function watchRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => seen.push(`${request.method} ${new URL(request.url).pathname}`));
  return seen;
}
const mediaRequests = (seen: string[]) => seen.filter((r) => r.includes('/api/media/'));

/** Rename and Delete are in the header's "⋯" menu. */
async function fromMenu(name: string, item: string) {
  await userEvent.click(await screen.findByRole('button', { name: t('common.optionsFor', { name }) }));
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
}
/** The summary's steps (shown while it is being prepared). */
const progress = () => screen.getByRole('list', { name: t('lecture.progress.label') });

// The bell of the shell waits for an idle moment too: not what these tests count.
vi.mock('../../shared/lib/usePageEnter', async (load) => ({ ...(await load<object>()), whenSettled: () => () => {} }));

describe('Lecture page: states', () => {
  it('renders from the course list while the lecture detail call (status check) hangs', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms', summary_status: 'PROCESSING', created_at: new Date().toISOString() }]);
    let detailCalls = 0;
    server.use(
      http.get('*/api/lectures/:lectureId/', async () => {
        detailCalls += 1;
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('heading', { level: 2, name: 'Normal forms' })).toBeInTheDocument();
    expect(screen.getByText(t('lectures.status.processing'))).toBeInTheDocument();
    expect(within(progress()).getByText(t('lecture.progress.preparing'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('lecture.back', { name: 'Databases' }) })).toHaveAttribute('href', `/courses/${lectures[0].course_id}`);
    await waitFor(() => expect(detailCalls).toBe(1)); // the poller's check, still pending
    expect(seen.some((r) => r.endsWith('/summary/'))).toBe(false);
  });

  it.each([
    ['a malformed lecture id', (l: CourseLecture) => `/courses/${l.course_id}/lectures/nope`],
    ['a malformed course id', (l: CourseLecture) => `/courses/nope/lectures/${l.lecture_id}`],
    ['an unknown lecture', (l: CourseLecture) => `/courses/${l.course_id}/lectures/30000000-0000-4000-8000-999999999999`],
    ['an unknown course', (l: CourseLecture) => `/courses/10000000-0000-4000-8000-999999999999/lectures/${l.lecture_id}`],
  ])('%s shows "not found"', async (_label, url) => {
    const { lectures } = seed([{ lecture_name: 'Normal forms' }]);
    await open(url(lectures[0]));
    expect(await screen.findByRole('heading', { name: t('lecture.notFound.title') })).toBeInTheDocument();
  });

  it('a lecture of another course shows "not found", with a link back to the course in the URL', async () => {
    const { other, lectures } = seed([{ lecture_name: 'Normal forms' }]);
    await open(`/courses/${other.course_id}/lectures/${lectures[0].lecture_id}`);
    expect(await screen.findByRole('heading', { name: t('lecture.notFound.title') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('lecture.back', { name: 'Networks' }) })).toHaveAttribute('href', `/courses/${other.course_id}`);
  });

  it('shows a loading state, then an error with a retry that recovers', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms' }]);
    server.use(http.get('*/api/courses/:courseId/lectures/', () => HttpResponse.json({ error: 'boom' }, { status: 500 })));
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.loadError'))).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Normal forms' })).toBeInTheDocument();
  });

  it('a missing file says so, with no download', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms', file_url: null, file_exists: false }]);
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.file.missing.title'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lecture.file.download') })).not.toBeInTheDocument();
    expect(mediaRequests(seen)).toEqual([]);
  });

  it('Delete asks first; Cancel keeps the lecture and sends nothing', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms' }]);
    const { router } = await open(pageUrl(lectures[0]));
    await fromMenu('Normal forms', t('courses.card.delete'));
    const dialog = screen.getByRole('alertdialog', { name: t('common.deleteTitle', { name: 'Normal forms' }) });
    expect(within(dialog).getByText(t('lectures.delete.confirmBody'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: t('common.cancel') })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe(pageUrl(lectures[0]));
    expect(screen.queryByText(t('lectures.delete.pending', { name: 'Normal forms' }))).not.toBeInTheDocument();
    expect(storedLectures()).toHaveLength(1);
  });

  it('Delete returns to the course page with the undo toast; the lecture page meanwhile says "being deleted" with Undo', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms' }, { lecture_name: 'Joins' }]);
    const { router } = await open(pageUrl(lectures[0]));
    await fromMenu('Normal forms', t('courses.card.delete'));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('common.delete') }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/courses/${lectures[0].course_id}`));
    expect(await screen.findByText(t('lectures.delete.pending', { name: 'Normal forms' }))).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Normal forms' })).not.toBeInTheDocument();

    await act(() => router.navigate(pageUrl(lectures[0])));
    expect(await screen.findByText(t('lecture.deleting.title', { name: 'Normal forms' }))).toBeInTheDocument();
    // Undo on the page also closes the toast.
    const banner = screen.getByText(t('lecture.deleting.title', { name: 'Normal forms' })).closest('[role="status"]') as HTMLElement;
    await userEvent.click(within(banner).getByRole('button', { name: t('lectures.delete.undo') }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Normal forms' })).toBeInTheDocument();
    expect(screen.queryByText(t('lectures.delete.pending', { name: 'Normal forms' }))).not.toBeInTheDocument();
    expect(storedLectures()).toHaveLength(2);
  });

  it('once the DELETE is on its way, "being deleted" offers no Undo', async () => {
    const { course, lectures } = seed([{ lecture_name: 'Normal forms' }]);
    server.use(
      http.delete('*/api/courses/:courseId/lectures/:lectureId/delete/', async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    pendingDeletes.hide({ courseId: course.course_id, lectureId: lectures[0].lecture_id, name: 'Normal forms' });
    pendingDeletes.send(lectures[0].lecture_id, { onDone: () => {}, onFailed: () => {} });
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.deleting.tooLate'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lectures.delete.undo') })).not.toBeInTheDocument();
  });

  it('renames from the page', async () => {
    const { lectures } = seed([{ lecture_name: 'Normal forms' }]);
    await open(pageUrl(lectures[0]));
    await fromMenu('Normal forms', t('lectures.rename.action'));
    const field = screen.getByRole('textbox', { name: t('lectures.rename.name') });
    await userEvent.clear(field);
    await userEvent.type(field, 'Normalisation');
    await userEvent.click(screen.getByRole('button', { name: t('lectures.rename.submit') }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Normalisation' })).toBeInTheDocument();
  });
});

describe('Lecture page: summary', () => {
  it('READY: renders the Markdown summary (lazy), headings below the page\'s h3', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, '## Overview\n\nInner and outer joins.\n\n| Join | Keeps |\n|---|---|\n| LEFT | all left rows |\n');
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('heading', { level: 4, name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: t('lecture.summary.title') })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: t('lecture.summary.table') })).getByRole('cell', { name: 'all left rows' })).toBeInTheDocument();
  });

  it('409 (not ready after all): shows "being prepared" and the status goes back to Processing (checked again)', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY', created_at: new Date().toISOString() }]);
    server.use(
      http.get('*/api/lectures/:lectureId/summary/', () => HttpResponse.json({ error: 'Summary is not ready yet', summary_status: 'PROCESSING' }, { status: 409 }), {
        once: true,
      }),
    );
    let checks = 0;
    server.use(
      http.get('*/api/lectures/:lectureId/', async () => {
        checks += 1;
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    await open(pageUrl(lectures[0]));
    await waitFor(() => expect(checks).toBe(1));
    expect(within(progress()).getByText(t('lecture.progress.preparing'))).toBeInTheDocument();
    expect(screen.getByText(t('lectures.status.processing'))).toBeInTheDocument();
  });

  // The loop to avoid: list/check says READY → summary 409 → Processing → check says READY → 409 …
  it('409 again after the status was reset once: stops asking and shows "not available" with Retry', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: 'READY', created_at: new Date().toISOString() }]);
    let summaryCalls = 0;
    let checks = 0;
    server.events.on('request:start', ({ request }) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith('/summary/')) summaryCalls += 1;
      else if (/\/api\/lectures\/[^/]+\/$/.test(path)) checks += 1;
    });
    server.use(
      http.get('*/api/lectures/:lectureId/summary/', () => HttpResponse.json({ error: 'Summary is not ready yet', summary_status: 'PROCESSING' }, { status: 409 })),
    );
    await open(pageUrl(lectures[0]));
    // 409 → Processing → one check answers READY (the default detail handler) → 409 again → stop.
    expect(await screen.findByText(t('lecture.summary.unavailable'))).toBeInTheDocument();
    expect([summaryCalls, checks]).toEqual([2, 1]);
    expect(screen.getByText(t('lectures.status.ready'))).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect([summaryCalls, checks]).toEqual([2, 1]);

    // Retry asks once more; still 409: still "not available", and no new status cycle.
    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    await waitFor(() => expect(summaryCalls).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect([summaryCalls, checks]).toEqual([3, 1]);
    expect(screen.getByText(t('lecture.summary.unavailable'))).toBeInTheDocument();
    expect(screen.getByText(t('lectures.status.ready'))).toBeInTheDocument();
  });

  it('503: an error with Retry that recovers', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, 'Recovered summary.');
    server.use(http.get('*/api/lectures/:lectureId/summary/', () => HttpResponse.json({ error: 'Failed to fetch summary: timeout' }, { status: 503 })));
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.summary.loadError'))).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText('Recovered summary.')).toBeInTheDocument();
  });

  it.each([
    ['FAILED', 'lecture.failed.title'],
    ['PENDING', 'lecture.failed.pendingTitle'],
  ] as const)('%s: says what happened and offers "Upload again", without asking for the summary', async (status, key) => {
    const { lectures } = seed([{ lecture_name: 'Joins', summary_status: status }]);
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('heading', { level: 4, name: t(key) })).toBeInTheDocument();
    expect(screen.getByText(t('lecture.failed.body'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('lectures.replace.action') })).toBeInTheDocument();
    // The original file can still be opened and downloaded.
    expect(screen.getByRole('button', { name: t('lecture.file.download') })).toBeInTheDocument();
    expect(seen.some((r) => r.endsWith('/summary/'))).toBe(false);
    expect(screen.queryByRole('button', { name: t('lecture.summary.export.pdf') })).not.toBeInTheDocument();
  });

  it('an empty summary says so', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, '   ');
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.summary.empty'))).toBeInTheDocument();
  });

  it('exports PDF and Word one at a time, named after the lecture', async () => {
    const { lectures } = seed([{ lecture_name: 'Week 3: Joins' }]);
    setStoredSummary(lectures[0].lecture_id, 'Summary.');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get(
        '*/api/summarize/summary/:lectureId/:format/',
        async () => {
          await gate;
          return undefined;
        },
        { once: true },
      ),
    );
    await open(pageUrl(lectures[0]));
    const pdfButton = await screen.findByRole('button', { name: t('lecture.summary.export.pdf') });
    await userEvent.click(pdfButton);
    expect(screen.getByRole('button', { name: t('lecture.summary.export.exporting') })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: t('lecture.summary.export.word') })).toBeDisabled();
    release();
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Week 3 Joins - summary.pdf']));
    await userEvent.click(screen.getByRole('button', { name: t('lecture.summary.export.word') }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Week 3 Joins - summary.pdf', 'Week 3 Joins - summary.docx']));
  });

  it('an export error is shown clearly', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, 'Summary.');
    server.use(http.get('*/api/summarize/summary/:lectureId/:format/', () => HttpResponse.json({ error: 'Summary not ready' }, { status: 404 })));
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: t('lecture.summary.export.word') }));
    expect(await screen.findByText(t('lecture.summary.export.failed', { reason: t('errors.summaryNotReady') }))).toBeInTheDocument();
    expect(saved).toEqual([]);
  });
});

describe('Lecture page: motion', () => {
  it('a deep link loads with no fade; the same page reached inside the app fades its new content in', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }, { lecture_name: 'Indexes' }]);
    setStoredSummary(lectures[0].lecture_id, '## Overview\n\nInner and outer joins.');
    setStoredSummary(lectures[1].lecture_id, '## B+ trees\n\nHow an index is stored.');
    const user = userEvent.setup();
    await open(pageUrl(lectures[0]));
    // The Markdown chunk loads lazily; cold (first test in the run) it can take over a second.
    expect(await screen.findByRole('heading', { level: 4, name: 'Overview' }, { timeout: 5_000 })).toBeInTheDocument();
    expect(document.querySelector('.content-enter')).toBeNull();

    await user.click(screen.getByRole('link', { name: t('lecture.back', { name: 'Databases' }) }));
    await user.click(await screen.findByRole('link', { name: 'Indexes' }));
    const summary = await screen.findByRole('heading', { level: 4, name: 'B+ trees' });
    // The summary replaced a skeleton after an in-app navigation: it fades in.
    expect(summary.closest('.content-enter')).not.toBeNull();
    // The lecture list was already loaded (no skeleton): the header does not fade.
    expect(screen.getByRole('heading', { level: 2, name: 'Indexes' }).closest('.content-enter')).toBeNull();
  });
});

describe('Lecture page: file', () => {
  it('the thumbnail canvas stays hidden, the spinner holding its box, until the page has been drawn', async () => {
    pdf.thumbnailDraw = 'held';
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const { container } = await open(pageUrl(lectures[0]));
    await waitFor(() => expect(pdf.rendered).toContainEqual({ page: 1, width: 120, height: 170 }));
    // Drawing: the canvas is out of the layout (it would jump from the default 300 × 150).
    const canvas = container.querySelector('canvas')!;
    expect(canvas).toHaveAttribute('hidden');
    expect(screen.queryByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).not.toBeInTheDocument();
    expect(screen.getByText(t('lecture.file.preparing'))).toBeInTheDocument();
    // The reserved box keeps its size whatever is inside.
    expect(canvas.parentElement).toHaveClass('h-[170px]', 'w-[120px]');

    await act(async () => pdf.releaseThumbnail());
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).not.toHaveAttribute('hidden');
    expect(screen.queryByText(t('lecture.file.preparing'))).not.toBeInTheDocument();
  });

  it('a first page that fails to draw shows the file icon; "Open" and "Download original" still work', async () => {
    pdf.thumbnailDraw = 'fail';
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const { container } = await open(pageUrl(lectures[0]));
    await waitFor(() => expect(pdf.rendered).toContainEqual({ page: 1, width: 120, height: 170 }));
    await waitFor(() => expect(container.querySelector('canvas')).toBeNull());
    expect(screen.queryByText(t('lecture.file.preparing'))).not.toBeInTheDocument();
    const box = container.querySelector('.h-\\[170px\\]')!;
    expect(box.querySelector('svg')).not.toBeNull(); // the PDF icon

    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.download') }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.open') }));
    const viewer = screen.getByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) });
    expect(within(viewer).getByRole('img', { name: t('lecture.viewer.pageImage', { page: 1, total: 3, name: 'Joins' }) })).toBeInTheDocument();
  });

  it('PDF: fetches the file from our own API base (never the list\'s host), shows a thumbnail and opens the viewer', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const urls: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('/api/media/')) urls.push(request.url);
    });
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).origin).toBe(window.location.origin);
    expect(new URL(urls[0]).pathname).toBe(new URL(lectures[0].file_url!).pathname);
    expect(pdf.opened).toBe(1);
    // The thumbnail fits a reserved 120 × 170 box.
    expect(pdf.rendered).toContainEqual({ page: 1, width: 120, height: 170 });

    const openButton = screen.getByRole('button', { name: t('lecture.file.open') });
    await userEvent.click(openButton);
    const viewer = screen.getByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) });
    expect(viewer).toHaveFocus();
    expect(within(viewer).getByText(t('lecture.viewer.page', { page: 1, total: 3 }))).toBeInTheDocument();
    expect(within(viewer).getByRole('img', { name: t('lecture.viewer.pageImage', { page: 1, total: 3, name: 'Joins' }) })).toBeInTheDocument();
    expect(pdf.rendered).toContainEqual({ page: 1, width: 600 });
    expect(within(viewer).getByRole('button', { name: t('lecture.viewer.previous') })).toHaveAttribute('aria-disabled', 'true');

    await userEvent.click(within(viewer).getByRole('button', { name: t('lecture.viewer.next') }));
    expect(within(viewer).getByText(t('lecture.viewer.page', { page: 2, total: 3 }))).toBeInTheDocument();
    expect(pdf.rendered).toContainEqual({ page: 2, width: 600 });

    fireEvent.keyDown(viewer, { key: 'End' });
    expect(within(viewer).getByText(t('lecture.viewer.page', { page: 3, total: 3 }))).toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: t('lecture.viewer.next') })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.keyDown(viewer, { key: 'ArrowLeft' });
    fireEvent.keyDown(viewer, { key: 'PageUp' });
    expect(within(viewer).getByText(t('lecture.viewer.page', { page: 1, total: 3 }))).toBeInTheDocument();

    await userEvent.click(within(viewer).getByRole('button', { name: t('lecture.viewer.close') }));
    expect(screen.queryByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: t('lecture.file.open') })).toHaveFocus());
  });

  it('desktop: fits the whole page in 85% of the window height, with a "Fit width" toggle; mobile has no toggle', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const desktop = (query: string) => ({ matches: query === '(min-width: 1024px)', media: query, addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('matchMedia', desktop);
    vi.stubGlobal('innerHeight', 1000);
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: t('lecture.file.open') }));
    const viewer = screen.getByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) });
    await waitFor(() => expect(pdf.rendered).toContainEqual({ page: 1, width: 600, height: 850 }));

    await userEvent.click(within(viewer).getByRole('button', { name: t('lecture.viewer.fitWidth') }));
    await waitFor(() => expect(pdf.rendered.at(-1)).toEqual({ page: 1, width: 600, height: undefined }));
    await userEvent.click(within(viewer).getByRole('button', { name: t('lecture.viewer.fitPage') }));
    await waitFor(() => expect(pdf.rendered.at(-1)).toEqual({ page: 1, width: 600, height: 850 }));
  });

  it('mobile: always fits the width, no toggle', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: t('lecture.file.open') }));
    const viewer = screen.getByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) });
    await waitFor(() => expect(pdf.rendered.at(-1)).toEqual({ page: 1, width: 600, height: undefined }));
    expect(within(viewer).queryByRole('button', { name: t('lecture.viewer.fitWidth') })).not.toBeInTheDocument();
  });

  it('in Arabic, the left arrow goes to the next page', async () => {
    setPreferences({ lang: 'ar' });
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: i18n.t('lecture.file.open') }));
    const viewer = screen.getByRole('region', { name: i18n.t('lecture.viewer.label', { name: 'Joins' }) });
    fireEvent.keyDown(viewer, { key: 'ArrowLeft' });
    expect(within(viewer).getByText(i18n.t('lecture.viewer.page', { page: 2, total: 3 }))).toBeInTheDocument();
  });

  it('"Download original" reuses the PDF already fetched and names it after the lecture', async () => {
    const { lectures } = seed([{ lecture_name: 'Week 3: Joins / Keys' }]);
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Week 3: Joins / Keys' }) });
    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.download') }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Week 3 Joins Keys.pdf']));
    expect(mediaRequests(seen)).toHaveLength(1);
  });

  it('above 20 MB: no automatic thumbnail, the icon and "Open", which then downloads it', async () => {
    const { lectures } = seed([{ lecture_name: 'Big scan' }]);
    // The first answer says 25 MB (the client stops before the body); the next one is the real file.
    server.use(
      http.get('*/api/media/:s/:c/:f/', () => new HttpResponse(new Uint8Array(8), { headers: { 'Content-Length': String(25 * 1024 * 1024) } }), {
        once: true,
      }),
    );
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.file.tooLarge'))).toBeInTheDocument();
    expect(pdf.opened).toBe(0);
    expect(mediaRequests(seen)).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.open') }));
    expect(await screen.findByRole('region', { name: t('lecture.viewer.label', { name: 'Big scan' }) })).toBeInTheDocument();
    expect(mediaRequests(seen)).toHaveLength(2);
    expect(pdf.opened).toBe(1);
  });

  it('a damaged or password-protected PDF falls back to the icon with a message; download still works', async () => {
    pdf.fail = true;
    const { lectures } = seed([{ lecture_name: 'Locked' }]);
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t('lecture.file.unreadable'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lecture.file.open') })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.download') }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Locked.pdf']));
  });

  it('a failed download of the PDF shows Retry', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    server.use(http.get('*/api/media/:s/:c/:f/', () => HttpResponse.json({ error: 'boom' }, { status: 502 }), { once: true }));
    await open(pageUrl(lectures[0]));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(t('lecture.file.previewFailed', { reason: '' }).trim());
    await userEvent.click(within(banner).getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
  });

  it.each(['docx', 'pptx'] as const)('%s: icon only, no automatic fetch and no pdf.js; download fetches it with its own extension', async (ext) => {
    const { lectures } = seed([{ lecture_name: 'Slides', filename: `30000000-0000-4000-8000-00000000abcd.${ext}` }]);
    // The list's file_url must point at the same stored file.
    const lecture = storedLectures()[0];
    lecture.file_url = lecture.file_url!.replace(/[^/]+\/$/, `${lecture.filename}/`);
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByText(t(`lecture.file.type.${ext}`))).toBeInTheDocument();
    expect(screen.getByText(t('lecture.file.noPreview'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lecture.file.open') })).not.toBeInTheDocument();
    expect(mediaRequests(seen)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: t('lecture.file.download') }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual([`Slides.${ext}`]));
    expect(mediaRequests(seen)).toHaveLength(1);
    expect(pdf.opened).toBe(0);
  });
});

describe('Lecture page: cleanup', () => {
  it('leaving the page destroys the PDF document and revokes object URLs', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, 'Summary.');
    const { router } = await open(pageUrl(lectures[0]));
    await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) });
    await userEvent.click(screen.getByRole('button', { name: t('lecture.summary.export.pdf') }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(revoked).toEqual([]);
    await act(() => router.navigate('/courses'));
    await waitFor(() => expect(pdf.destroyed).toBeGreaterThanOrEqual(1));
    expect(revoked).toEqual([saved[0].url]);
  });

  it('the thumbnail waits until the page has painted, the browser is idle and the card is near the viewport', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const idle: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
    vi.stubGlobal('cancelIdleCallback', () => {});
    let intersect: (visible: boolean) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
          intersect = (visible) => callback([{ isIntersecting: visible }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    await screen.findByRole('heading', { level: 2, name: 'Joins' });
    // The box is there from the start (no layout shift), with Open and Download already usable.
    expect(screen.getByText(t('lecture.file.preparing'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('lecture.file.open') })).toBeInTheDocument();

    // Far from the viewport: nothing.
    act(() => intersect(false));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(idle).toHaveLength(0);
    // Near it: after two frames, it waits for idle time …
    act(() => intersect(true));
    await waitFor(() => expect(idle).toHaveLength(1));
    expect(mediaRequests(seen)).toEqual([]);
    expect(pdf.opened).toBe(0);
    // … and only then downloads and opens the file.
    act(() => idle[0]());
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
    expect(mediaRequests(seen)).toHaveLength(1);
  });

  it('the thumbnail waits until the summary has rendered', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    setStoredSummary(lectures[0].lecture_id, '## Overview\n\nInner and outer joins.');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get('*/api/lectures/:lectureId/summary/', async () => {
        await gate;
        return undefined;
      }),
    );
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    await screen.findByRole('heading', { level: 2, name: 'Joins' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mediaRequests(seen)).toEqual([]);
    release();
    expect(await screen.findByRole('heading', { level: 4, name: 'Overview' })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
    expect(mediaRequests(seen)).toHaveLength(1);
  });

  it(`a summary that hangs does not block the thumbnail: it starts after ${SUMMARY_WAIT_MS / 1000} s`, async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    server.use(
      http.get('*/api/lectures/:lectureId/summary/', async () => {
        await delay('infinite');
        return undefined;
      }),
    );
    const seen = watchRequests();
    const started = Date.now();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) }, { timeout: SUMMARY_WAIT_MS + 2_000 })).toBeInTheDocument();
    expect(Date.now() - started).toBeGreaterThanOrEqual(SUMMARY_WAIT_MS - 100);
    expect(mediaRequests(seen)).toHaveLength(1);
    expect(screen.getByText(t('lecture.summary.loading'))).toBeInTheDocument(); // the summary is still loading
  }, 10_000);

  it.each([
    ['PROCESSING (no summary yet)', { summary_status: 'PROCESSING' as const, created_at: new Date().toISOString() }, null],
    ['READY with a summary error', {}, 503],
  ])('%s: nothing to wait for, the thumbnail starts before the fallback', async (_label, overrides, summaryStatus) => {
    const { lectures } = seed([{ lecture_name: 'Joins', ...overrides }]);
    if (summaryStatus) server.use(http.get('*/api/lectures/:lectureId/summary/', () => HttpResponse.json({ error: 'down' }, { status: summaryStatus })));
    server.use(
      http.get('*/api/lectures/:lectureId/', async () => {
        await delay('infinite');
        return undefined;
      }),
    );
    const started = Date.now();
    await open(pageUrl(lectures[0]));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
    expect(Date.now() - started).toBeLessThan(SUMMARY_WAIT_MS);
  });

  it('"Open" before the page has settled starts at once', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    vi.stubGlobal('requestIdleCallback', () => 1); // never idle
    vi.stubGlobal('cancelIdleCallback', () => {});
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: t('lecture.file.open') }));
    const viewer = await screen.findByRole('region', { name: t('lecture.viewer.label', { name: 'Joins' }) });
    expect(within(viewer).getByRole('img', { name: t('lecture.viewer.pageImage', { page: 1, total: 3, name: 'Joins' }) })).toBeInTheDocument();
    expect(mediaRequests(seen)).toHaveLength(1);
  });

  it('"Download original" before the page has settled starts at once; the thumbnail then reuses the file', async () => {
    const { lectures } = seed([{ lecture_name: 'Joins' }]);
    const idle: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
    vi.stubGlobal('cancelIdleCallback', () => {});
    const seen = watchRequests();
    await open(pageUrl(lectures[0]));
    await userEvent.click(await screen.findByRole('button', { name: t('lecture.file.download') }));
    await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Joins.pdf']));
    expect(mediaRequests(seen)).toHaveLength(1);
    await waitFor(() => expect(idle.length).toBeGreaterThan(0));
    act(() => idle.forEach((callback) => callback()));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Joins' }) })).toBeInTheDocument();
    expect(mediaRequests(seen)).toHaveLength(1);
  });

  it('switching to another lecture aborts the first file download and destroys its document', async () => {
    const { lectures } = seed([{ lecture_name: 'Slow' }, { lecture_name: 'Fast' }]);
    const aborted: string[] = [];
    server.use(
      http.get('*/api/media/:s/:c/:fileName/', async ({ request, params }) => {
        if (String(params.fileName).startsWith(lectures[0].lecture_id)) {
          request.signal.addEventListener('abort', () => aborted.push('Slow'));
          await delay('infinite');
        }
        return undefined;
      }),
    );
    const seen = watchRequests();
    const { router } = await open(pageUrl(lectures[0]));
    await screen.findByRole('heading', { level: 2, name: 'Slow' });
    await waitFor(() => expect(mediaRequests(seen)).toHaveLength(1));
    await act(() => router.navigate(pageUrl(lectures[1])));
    expect(await screen.findByRole('img', { name: t('lecture.file.thumbnail', { name: 'Fast' }) })).toBeInTheDocument();
    await waitFor(() => expect(aborted).toEqual(['Slow']));
    expect(pdf.opened).toBe(1);

    await act(() => router.navigate(pageUrl(lectures[0])));
    await waitFor(() => expect(pdf.destroyed).toBe(1));
  });
});
