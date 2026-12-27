import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { quizId, sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { signOut } from '../auth/session';
import { fileProgress } from './create';
import { quizDeletes } from './quizDeletes';
import './forms'; // loaded before the tests' clock starts
import './quizzesChunk';

const t = i18n.t.bind(i18n);
const [COURSE, LECTURE] = [sampleQuiz('en').course_id!, sampleQuiz('en').lecture_id!];
let db: QuizServer;
let before: ((call: string, search: string) => Promise<Response | void> | Response | void) | undefined;

/** `n` is also its age: 1 is the oldest. */
const make = (n: number, title: string, over: Partial<ServerQuiz> = {}): ServerQuiz => ({ ...sampleQuiz('en', n), title, created_at: new Date(1_760_000_000_000 + n * 60_000).toISOString(), ...over });
const lecture = (n: number, filename: string) => ({ lecture_id: `30000000-0000-4000-8000-00000000000${n}`, lecture_name: `Week ${n}`, filename, has_file: true, file_exists: true, created_at: '2026-10-01T08:00:00Z' });

function install(quizzes: ServerQuiz[]) {
  const mock = quizHandlers(quizzes, (call, _, search) => before?.(call, search));
  db = mock.quiz;
  server.use(
    mock.handler,
    http.get('*/api/lectures/names/', () => HttpResponse.json({ lectures: [{ lecture_id: LECTURE, lecture_name: 'Week 1', course_id: COURSE, course_name: 'Databases' }] })),
    http.get('*/api/courses/', () => HttpResponse.json({ count: 1, courses: [{ course_id: COURSE, course_name: 'Databases', course_teacher: '', lecture_count: 5, lectures: [], created_at: '2026-10-01T08:00:00Z' }] })),
    http.get('*/api/courses/:id/lectures/', () => HttpResponse.json({ course: { course_id: COURSE, course_name: 'Databases' }, lectures: [lecture(1, 'a.pdf'), lecture(2, 'b.docx'), lecture(3, 'c.pptx'), lecture(4, 'd.doc'), lecture(5, 'e.txt')], count: 5 })),
  );
}
beforeEach(() => {
  setPreferences({ lang: 'en' });
  before = undefined;
});

async function open() {
  const app = await renderApp('/quizzes', { token: makeToken() });
  return { user: userEvent.setup(), path: () => app.router.state.location.pathname, router: app.router };
}
const titles = (region: string) => within(screen.getByRole('region', { name: region })).getAllByRole('listitem').map((item) => within(item).getAllByRole('link')[0].textContent);

describe('the quizzes page', () => {
  it('by state: what waits first, those that failed last; each once, with one action', async () => {
    const quizzes = [make(1, 'Done'), make(2, 'Open'), make(3, 'Fresh'), make(4, 'Failed', { status: 'FAILED' }), make(5, 'Preparing', { status: 'PENDING' })];
    install(quizzes);
    db.attempt(quizzes[0], ['right', 'right', 'right', 'right', 'wrong'], true);
    db.attempt(quizzes[1], ['right', 'right']);
    await open();
    await screen.findByRole('link', { name: / Fresh$/ });
    expect(screen.getAllByRole('region').map((region) => [document.getElementById(region.getAttribute('aria-labelledby')!)?.textContent, titles(document.getElementById(region.getAttribute('aria-labelledby')!)!.textContent!)])).toEqual([
      [t('quiz.page.sections.now'), ['Open', 'Preparing']],
      [t('quiz.page.sections.new'), ['Fresh']],
      [t('quiz.page.sections.done'), ['Done']],
      [t('quiz.page.sections.failed'), ['Failed']],
    ]);
    expect(screen.getByText(t('quiz.page.count', { count: 5 }))).toBeInTheDocument();
    const action = (key: 'start' | 'continue' | 'result' | 'why', name: string) => screen.getByRole('link', { name: t('quiz.page.actionLabel', { action: t(`quiz.page.${key}`), name }) });
    expect(screen.getAllByRole('link', { name: / Fresh$/ })).toHaveLength(1); // the button beside it is the same link
    expect(action('start', 'Fresh')).toHaveAttribute('href', `/quizzes/${quizId(3)}`);
    expect(action('continue', 'Open')).toHaveAttribute('href', `/quizzes/${quizId(2)}`);
    expect(action('why', 'Failed')).toHaveAttribute('href', `/quizzes/${quizId(4)}`);
    expect(action('result', 'Done')).toHaveAttribute('href', `/quizzes/${quizId(1)}/results/${db.state.attempts[0].attempt_id}`);
    expect(screen.getByText(t('quizzesOf.done', { percentage: 80 }))).toBeInTheDocument();
    expect((await screen.findAllByText('Databases')).length).toBeGreaterThan(0);
  });

  it('finished ones: the one submitted last is first; five of a section, then all of them', async () => {
    const quizzes = Array.from({ length: 7 }, (_, i) => make(i + 1, `Quiz ${i + 1}`));
    install(quizzes);
    for (const n of [6, 7, 5, 4, 3, 2, 1]) {
      const id = db.attempt(quizzes[n - 1], ['right'], true);
      db.state.attempts.find((attempt) => attempt.attempt_id === id)!.submitted_at = new Date(1_770_000_000_000 - n * 1000).toISOString();
    }
    const { user } = await open();
    await screen.findByRole('link', { name: / Quiz 1$/ });
    await waitFor(() => expect(titles(t('quiz.page.sections.done'))).toEqual(['Quiz 1', 'Quiz 2', 'Quiz 3', 'Quiz 4', 'Quiz 5']));
    await user.click(screen.getByRole('button', { name: t('quizzesOf.all', { count: 7 }) }));
    expect(titles(t('quiz.page.sections.done'))).toHaveLength(7);
    expect(screen.getByRole('link', { name: / Quiz 6$/ })).toHaveFocus();
  });

  it('more than one page: all are loaded, a count is shown only when it is certain, and each quiz is there once', async () => {
    const quizzes = Array.from({ length: 120 }, (_, i) => make(i + 1, `Quiz ${i + 1}`));
    install(quizzes);
    db.attempt(quizzes[0], ['right']); // begun long ago, on the last page
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    before = (_, search) => (search.includes('page=2&') ? gate : undefined);
    const { user } = await open();
    await screen.findByRole('link', { name: / Quiz 120$/ });
    expect(titles(t('quiz.page.sections.now'))).toEqual(['Quiz 1']);
    expect(await screen.findByRole('button', { name: t('quiz.page.all') })).toBeInTheDocument();
    release();
    await user.click(await screen.findByRole('button', { name: t('quizzesOf.all', { count: 119 }) }));
    expect(titles(t('quiz.page.sections.new'))).toHaveLength(119);
    expect(screen.getAllByRole('link', { name: / Quiz 1$/ })).toHaveLength(1);
  });

  it('more than 500: the latest, and the older ones when asked for', async () => {
    install(Array.from({ length: 520 }, (_, i) => make(i + 1, `Quiz ${i + 1}`)));
    const { user } = await open();
    expect(await screen.findByText(t('quiz.page.limit', { count: 500 }), {}, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('quiz.page.older') }));
    expect(await screen.findByRole('button', { name: t('quizzesOf.all', { count: 520 }) })).toBeInTheDocument();
    expect(screen.queryByText(t('quiz.page.limit', { count: 500 }))).not.toBeInTheDocument();
  });

  it('none yet: one sentence and one button', async () => {
    install([]);
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: t('quiz.page.first') }));
    expect(await screen.findByRole('dialog', { name: t('quiz.create.title') })).toBeInTheDocument();
  });

  it('cannot be loaded: says so, and trying again works', async () => {
    install([make(1, 'One')]);
    before = (call) => (call.includes('/mine/') ? HttpResponse.json({}, { status: 400 }) : undefined);
    const { user } = await open();
    expect(await screen.findByText(t('quiz.page.loadError'))).toBeInTheDocument();
    before = undefined;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByRole('link', { name: / One$/ })).toBeInTheDocument();
  });
});

describe('a new quiz from here', () => {
  it('from a lecture: the only course is skipped, PowerPoint can be chosen, other types say why not, and one quiz is made', async () => {
    install([]);
    const { user, path } = await open();
    await user.click(await screen.findByRole('button', { name: t('quiz.page.first') }));
    await user.click(await screen.findByRole('button', { name: new RegExp(t('quiz.new.lectureSource')) }));
    expect(await screen.findByRole('button', { name: /Week 4/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Week 4/ })).toHaveTextContent(t('quiz.create.reasons.oldWord'));
    expect(screen.getByRole('button', { name: /Week 5/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Week 5/ })).toHaveTextContent(t('quiz.create.reasons.fileType', { types: 'PDF, Word, or PowerPoint' }));
    await user.click(screen.getByRole('button', { name: /Week 3/ }));
    await user.click(await screen.findByRole('button', { name: t('quiz.new.back') }));
    await user.click(await screen.findByRole('button', { name: /Week 2/ }));
    await user.click(await screen.findByRole('button', { name: t('quiz.new.back') }));
    await user.click(await screen.findByRole('button', { name: /Week 1/ }));
    await user.click(await screen.findByRole('button', { name: t('quiz.create.submit') }));
    await waitFor(() => expect(path()).toBe(`/quizzes/${quizId(501)}`));
    expect(db.state.created).toEqual([['existing', expect.objectContaining({ lecture_id: lecture(1, '').lecture_id, course_id: COURSE, title: 'Week 1' })]]);
    expect(await screen.findByRole('link', { name: t('quiz.backToQuizzes') })).toBeInTheDocument();
  });

  it('from several lectures: straight to the choice', async () => {
    install([]);
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: t('quiz.page.first') }));
    await user.click(await screen.findByRole('button', { name: new RegExp(t('quiz.new.examSource')) }));
    expect(await screen.findAllByRole('checkbox')).toHaveLength(5);
  });

  describe('from a file', () => {
    const pdf = (name = 'Notes.pdf', content = 'text') => new File([content], name, { type: 'application/pdf' });
    async function toFile() {
      install([]);
      const app = await open();
      await app.user.click(await screen.findByRole('button', { name: t('quiz.page.first') }));
      await app.user.click(await screen.findByRole('button', { name: new RegExp(t('quiz.new.fileSource')) }));
      const input = await screen.findByLabelText(t('quiz.create.file'));
      const submit = () => app.user.click(screen.getByRole('button', { name: new RegExp(`${t('quiz.create.submit')}|${t('common.retry')}`) }));
      return { ...app, input, submit };
    }

    it('is checked here first: type, empty, too large, missing', async () => {
      const { input, submit } = await toFile();
      const user = userEvent.setup({ applyAccept: false });
      await submit();
      expect(screen.getByText(t('quiz.create.fileMissing'))).toBeInTheDocument();
      await user.upload(input, pdf('Notes.txt'));
      const refused = (reason: string) => expect(screen.getByText(`${reason} ${t('quiz.create.anotherFile')}`)).toBeInTheDocument();
      refused(t('quiz.problems.fileType', { types: 'PDF, Word, or PowerPoint' }));
      await user.upload(input, pdf('Old.doc'));
      expect(screen.getByText(t('errors.oldWord'))).toBeInTheDocument(); // it says what to do itself
      await user.upload(input, pdf('Old.PPT'));
      expect(screen.getByText(t('errors.oldSlides'))).toBeInTheDocument();
      await user.upload(input, pdf('Empty.pdf', ''));
      refused(t('quiz.problems.emptyFile'));
      const large = pdf('Large.pdf');
      Object.defineProperty(large, 'size', { value: 20 * 1024 * 1024 + 1 });
      await user.upload(input, large);
      refused(t('quiz.problems.fileSize', { max: 20 }));
      expect(screen.queryByText('Large.pdf')).not.toBeInTheDocument();
      await submit(); // the reason stays: there is no file to send
      refused(t('quiz.problems.fileSize', { max: 20 }));
      expect(db.state.created).toHaveLength(0);
    });

    it('is sent with the choices, and its page says that the quiz is being prepared', async () => {
      const { user, input, submit, path } = await toFile();
      await user.upload(input, pdf());
      await submit();
      await waitFor(() => expect(path()).toBe(`/quizzes/${quizId(501)}`), { timeout: 5000 });
      expect(db.state.created).toEqual([['file', expect.objectContaining({ title: 'Notes', num_questions: '10', question_mode: 'mixed' })]]);
      expect(await screen.findByText(t('quiz.preparing.queued'))).toBeInTheDocument();
      expect(fileProgress.get()).toBeNull();
    });

    it('refused by the virus check: our own words, never those of the server', async () => {
      const { user, input, submit } = await toFile();
      let sent = 0;
      before = (call) => (call.includes('/file/') && ++sent ? HttpResponse.json({ error: 'Malicious: 12 engines', reason: 'MALICIOUS_FILE' }, { status: 422 }) : undefined);
      await user.click(screen.getByRole('radio', { name: '15' }));
      await user.upload(input, pdf());
      await submit();
      const reason = `${t('quiz.problems.unsafe')} ${t('quiz.create.anotherFile')}`;
      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(screen.queryByText(/engines/)).not.toBeInTheDocument();
      // That file is gone, so it is not sent again; the other choices stay.
      expect(screen.queryByText('Notes.pdf')).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: '15' })).toBeChecked();
      await submit();
      expect(sent).toBe(1);
      await user.upload(input, pdf('Other.pdf'));
      expect(screen.queryByText(reason)).not.toBeInTheDocument();
      expect(screen.getByText('Other.pdf')).toBeInTheDocument();
    });
  });
});

describe('search and course', () => {
  const OTHER = '10000000-0000-4000-8000-000000000009';
  const GONE = '10000000-0000-4000-8000-000000000008';
  const search = () => screen.getByRole('textbox', { name: t('quiz.filter.search') });
  const course = () => screen.getByRole('combobox', { name: t('quiz.filter.course') });
  const all = () => within(screen.getByRole('main')).getAllByRole('listitem').map((item) => within(item).getAllByRole('link')[0].textContent);
  /** Ten: six of a lecture, two of another course (one failed), one of a deleted course, one from a file. */
  function installTen() {
    const quizzes = [
      ...Array.from({ length: 6 }, (_, i) => make(i + 1, `Quiz ${i + 1}`)),
      make(7, 'الأُسُس والمَبادِئ', { course_id: OTHER, lecture_id: null, source: 'EXAM' }),
      make(8, 'Failed', { course_id: OTHER, lecture_id: null, source: 'EXAM', status: 'FAILED' }),
      make(9, 'Old', { course_id: GONE, lecture_id: null, source: 'EXAM' }),
      make(10, 'Notes', { course_id: null, lecture_id: null, source: 'FILE' }),
    ];
    install(quizzes);
    const named = (course_id: string, course_name: string) => ({ course_id, course_name, course_teacher: '', lecture_count: 5, lectures: [], created_at: '2026-10-01T08:00:00Z' });
    server.use(http.get('*/api/courses/', () => HttpResponse.json({ count: 2, courses: [named(COURSE, 'Databases'), named(OTHER, 'هندسة البرمجيات')] })));
  }

  it('eight quizzes: no search', async () => {
    install(Array.from({ length: 8 }, (_, i) => make(i + 1, `Quiz ${i + 1}`)));
    await open();
    await screen.findByRole('link', { name: / Quiz 8$/ });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('nine of one course: a search, and nothing to choose', async () => {
    install(Array.from({ length: 9 }, (_, i) => make(i + 1, `Quiz ${i + 1}`)));
    await open();
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('a course, a word, both; the sections and counts follow, and the address keeps them', async () => {
    installTen();
    const { user, router } = await open();
    await screen.findByRole('link', { name: / Notes$/ });
    await waitFor(() => expect([...course().querySelectorAll('option')].map((option) => option.textContent)).toEqual([t('quiz.filter.all'), 'Databases', 'هندسة البرمجيات', t('quiz.filter.deleted'), t('quiz.filter.files')]));
    await user.selectOptions(course(), 'هندسة البرمجيات');
    expect(all()).toEqual(['الأُسُس والمَبادِئ', 'Failed']);
    expect(screen.getByText(t('quiz.page.count', { count: 2 }))).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?course=${OTHER}`);
    await user.type(search(), 'الاسس');
    expect(all()).toEqual(['الأُسُس والمَبادِئ']);
    expect(screen.queryByRole('region', { name: t('quiz.page.sections.failed') })).not.toBeInTheDocument();
    // The link to a quiz takes the filter along, for its way back.
    await user.clear(search());
    await user.selectOptions(course(), t('quiz.filter.deleted'));
    expect(all()).toEqual(['Old']);
    await user.selectOptions(course(), t('quiz.filter.files'));
    expect(all()).toEqual(['Notes']);
    await user.selectOptions(course(), t('quiz.filter.all'));
    await user.type(search(), 'DATABASES week'); // the course's name and the lecture's
    expect(all()).toEqual(['Quiz 6', 'Quiz 5', 'Quiz 4', 'Quiz 3', 'Quiz 2']);
    expect(screen.getByRole('button', { name: t('quizzesOf.all', { count: 6 }) })).toBeInTheDocument();
  });

  it('nothing found: one sentence, and a button that shows all again', async () => {
    installTen();
    const { user, router } = await open();
    await user.type(await screen.findByRole('textbox'), 'zzz');
    await user.click(await screen.findByRole('button', { name: t('quiz.filter.clear') }));
    expect(search()).toHaveValue('');
    expect(search()).toHaveFocus();
    expect(all()).toHaveLength(6); // five that are ready, and the failed one
    expect(router.state.location.search).toBe('');
  });

  it('not all quizzes are loaded: it does not say that there is none', async () => {
    install(Array.from({ length: 60 }, (_, i) => make(i + 1, i ? `Quiz ${i + 1}` : 'Oldest')));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    before = (_, search) => (search.includes('page=2&') ? gate : undefined);
    const { user } = await open();
    await user.type(await screen.findByRole('textbox'), 'oldest');
    await waitFor(() => expect(screen.getByText(t('quiz.filter.looking'))).toBeInTheDocument());
    expect(screen.queryByText(t('quiz.filter.nothing'))).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('link', { name: / Oldest$/ })).toBeInTheDocument();
  });

  it('an address with a course that was deleted: its quizzes, under a calm name', async () => {
    installTen();
    const app = await renderApp(`/quizzes?course=${GONE}`, { token: makeToken() });
    await screen.findByRole('link', { name: / Old$/ });
    await waitFor(() => expect(course()).toHaveDisplayValue(t('quiz.filter.deleted')));
    expect(all()).toEqual(['Old']);
    expect(app.router.state.location.search).toBe(`?course=${GONE}`);
  });
});

describe('deleting a quiz', () => {
  async function askFor(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole('button', { name: t('common.optionsFor', { name }) }));
    await user.click(screen.getByRole('menuitem', { name: t('common.delete') }));
    return screen.findByRole('alertdialog', { name: t('quiz.delete.title', { name }) });
  }
  const confirm = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(await askFor(user, name)).getByRole('button', { name: t('common.delete') }));
  /** The end of the ten seconds, or the X of the toast: it is sent. */
  const endUndo = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: t('common.dismiss') }));

  it('asks, says that the results go too, and sends nothing while it can be undone', async () => {
    install([make(1, 'One'), make(2, 'Two')]);
    const { user } = await open();
    expect(await askFor(user, 'One')).toHaveTextContent(t('quiz.delete.body'));
    expect(screen.getByRole('button', { name: t('common.cancel') })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: t('common.cancel') }));
    await confirm(user, 'One');
    await waitFor(() => expect(screen.queryByRole('link', { name: / One$/ })).not.toBeInTheDocument());
    expect(screen.getByText(t('quiz.page.count', { count: 1 }))).toBeInTheDocument();
    expect(screen.queryByText(t('quiz.delete.done', { name: 'One' }))).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('lectures.delete.undo') }));
    expect(await screen.findByRole('link', { name: / One$/ })).toBeInTheDocument();
    expect(db.state.deleted).toHaveLength(0);
  });

  it('it is sent after that, and the row does not come back', async () => {
    install([make(1, 'One'), make(2, 'Two')]);
    const { user } = await open();
    await confirm(user, 'One');
    await endUndo(user);
    await waitFor(() => expect(db.state.deleted).toEqual([quizId(1)]));
    // However fast the server is, "deleting…" can be read; then the same toast says that it is done.
    await waitFor(() => expect(quizDeletes.getSnapshot().size).toBe(0));
    expect(screen.queryByText(t('quiz.delete.done', { name: 'One' }))).not.toBeInTheDocument();
    expect(screen.getByText(t('quiz.delete.pending', { name: 'One' }))).toBeInTheDocument();
    expect(await screen.findByText(t('quiz.delete.done', { name: 'One' }))).toBeInTheDocument();
    await waitFor(() => expect(quizDeletes.getSnapshot().size).toBe(0));
    expect(screen.queryByRole('link', { name: / One$/ })).not.toBeInTheDocument();
  });

  it('it fails: the quiz is back, and trying again is offered', async () => {
    install([make(1, 'One')]);
    before = (call) => (call.startsWith('DELETE') ? HttpResponse.json({}, { status: 503 }) : undefined);
    const { user } = await open();
    await confirm(user, 'One');
    await endUndo(user);
    // The X did not close it: the same toast says how it went.
    expect(await screen.findByText(t('quiz.delete.failed', { name: 'One' }))).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: / One$/ })).toBeInTheDocument();
    before = undefined;
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(await screen.findByText(t('quiz.delete.done', { name: 'One' }))).toBeInTheDocument();
    expect(db.state.deleted).toEqual([quizId(1)]);
  });

  it('logging out during the ten seconds keeps it', async () => {
    install([make(1, 'One')]);
    const send = vi.fn();
    before = (call) => (call.startsWith('DELETE') ? send() : undefined) as undefined;
    const { user } = await open();
    await confirm(user, 'One');
    await waitFor(() => expect(quizDeletes.getSnapshot().size).toBe(1));
    act(() => signOut());
    expect(quizDeletes.getSnapshot().size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('its own page says that it is being deleted, with Undo', async () => {
    install([make(1, 'One')]);
    const { user, router } = await open();
    await confirm(user, 'One');
    await act(() => router.navigate(`/quizzes/${quizId(1)}`));
    const main = await screen.findByRole('main');
    expect(within(main).getByText(t('quiz.delete.pending', { name: 'One' }))).toBeInTheDocument();
    await user.click(within(main).getByRole('button', { name: t('lectures.delete.undo') }));
    expect(await screen.findByRole('button', { name: t('quiz.start.start') })).toBeInTheDocument();
  });
});
