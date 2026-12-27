import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { quizHandlers } from '../../test/msw/quizzes';
import { server } from '../../test/msw/server';
import { sampleQuiz, type QuizServer, type ServerQuiz } from '../../test/quizServer';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import '../quizzes/forms'; // loaded before the tests' clock starts
import '../quizzes/quizzesChunk';
import './progressChunk';

const t = i18n.t.bind(i18n);
const [COURSE, LECTURE] = [sampleQuiz('en').course_id!, sampleQuiz('en').lecture_id!];
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db: QuizServer;
let refuse: string[];
let lectures: Array<{ id: string; name: string; filename: string }>;

/** A finished quiz, `n` days after the first. Its five topics: "Topic 1" to "Topic 5". */
function finished(n: number, answers: string[], over: Partial<ServerQuiz> = {}) {
  const like = sampleQuiz('en', n);
  const quiz: ServerQuiz = { ...like, title: `Quiz ${n}`, ...over, questions: like.questions.map((question, i) => ({ ...question, topic: `Topic ${i + 1}` })) };
  db.state.quizzes.push(quiz);
  const attempt = db.attempt(quiz, answers, true);
  db.state.attempts.find((other) => other.attempt_id === attempt)!.submitted_at = new Date(Date.UTC(2026, 9, n, 9)).toISOString();
  return { quiz, attempt };
}
beforeEach(() => {
  setPreferences({ lang: 'en' });
  refuse = [];
  lectures = [{ id: LECTURE, name: 'Week 1', filename: 'a.pdf' }];
  const mock = quizHandlers([], (call) => (refuse.some((part) => call.includes(part)) ? HttpResponse.json({}, { status: 400 }) : undefined));
  db = mock.quiz;
  const full = (lecture: (typeof lectures)[number]) => ({ lecture_id: lecture.id, lecture_name: lecture.name, filename: lecture.filename, has_file: true, file_exists: true, created_at: '2026-10-01T08:00:00Z' });
  server.use(
    mock.handler,
    http.get('*/api/lectures/names/', ({ request }) => {
      if (refuse.includes('names')) return HttpResponse.json({}, { status: 400 });
      const ids = new URL(request.url).searchParams.get('ids')!.split(',');
      return HttpResponse.json({ lectures: lectures.filter((lecture) => ids.includes(lecture.id)).map((lecture) => ({ lecture_id: lecture.id, lecture_name: lecture.name, course_id: COURSE, course_name: 'Databases' })) });
    }),
    http.get('*/api/courses/', () => HttpResponse.json({ count: 1, courses: [{ course_id: COURSE, course_name: 'Databases', course_teacher: '', lecture_count: lectures.length, lectures: [], created_at: '2026-10-01T08:00:00Z' }] })),
    http.get('*/api/courses/:id/lectures/', () => HttpResponse.json({ course: { course_id: COURSE, course_name: 'Databases' }, lectures: lectures.map(full), count: lectures.length })),
  );
});
async function open() {
  const app = await renderApp('/progress', { token: makeToken() });
  return { user: userEvent.setup(), router: app.router };
}
const region = (key: 'topics' | 'scores' | 'lectures') => screen.findByRole('region', { name: t(`myProgress.${key}.title`) });
const numbers = () => within(screen.getByRole('region', { name: t('myProgress.numbers.title') })).getAllByRole('definition').map((item) => item.textContent);
const test = (topic: string) => screen.queryByRole('button', { name: t('myProgress.topics.testLabel', { topic }) });

describe('the progress page', () => {
  it('three numbers of all attempts; "I don\'t know" counts as wrong; difficulty in one line', async () => {
    const { quiz } = finished(1, ['right', 'wrong', 'right', "I don't know", 'wrong']);
    finished(2, ['right', 'right', 'right', 'right', 'wrong'], { difficulty: 4 });
    db.attempt(quiz, ['right', 'right', 'right', 'wrong', 'wrong'], true);
    db.state.attempts.at(-1)!.submitted_at = '2026-10-01T10:00:00Z';
    await open();
    await region('lectures');
    await waitFor(() => expect(screen.getByText(t('myProgress.difficulty', { level: 4 }))).toBeInTheDocument());
    expect(numbers()).toEqual(['60%', t('myProgress.numbers.correctOf', { correct: 9, total: 15 }), '2', t('myProgress.numbers.attempts', { count: 3 }), '80%', t('myProgress.numbers.latest', { percentage: 80 })]);
  });

  it('worth reviewing: how many wrong, where from, and the form opens with the lecture and the topic', async () => {
    for (const n of [1, 2, 3]) finished(n, ['right', 'wrong', n > 1 ? "I don't know" : 'right', n > 2 ? 'wrong' : 'right', 'right']);
    const { user, router } = await open();
    const topics = await region('topics');
    const rows = await within(topics).findAllByRole('listitem');
    // "Topic 4": one mistake in three is not a weakness.
    expect(rows.map((row) => row.textContent)).toEqual([
      `Topic 2Week 1 · Databases${t('myProgress.topics.wrong', { wrong: 3, total: 3 })}${t('myProgress.topics.test')}`,
      `Topic 3Week 1 · Databases${t('myProgress.topics.wrong', { wrong: 2, total: 3 })}${t('myProgress.topics.test')}`,
    ]);
    await user.click(test('Topic 3')!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Week 1')).toBeInTheDocument();
    // The topic is what the quiz is about: nothing to choose, and it can be changed.
    expect(within(dialog).getByText('Topic 3')).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: t('quiz.create.whole') })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('quiz.create.editTopicLabel') }));
    expect(within(dialog).getByRole('textbox', { name: t('quiz.create.topicLabel') })).toHaveFocus();
    await user.type(within(dialog).getByRole('textbox'), 'b');
    expect(within(dialog).queryByRole('button', { name: t('quiz.new.back') })).not.toBeInTheDocument();
    // Closed and opened again: the choices are kept. Another topic has its own.
    await user.click(within(dialog).getByRole('radio', { name: '20' }));
    await user.keyboard('{Escape}');
    await user.click(test('Topic 2')!);
    expect(within(await screen.findByRole('dialog')).getByText('Topic 2')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(test('Topic 3')!);
    expect(within(await screen.findByRole('dialog')).getByRole('radio', { name: '20' })).toBeChecked();
    expect(screen.getByText('Topic 3b')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('quiz.create.submit') }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/quizzes\//));
    expect(db.state.created).toEqual([['scope', expect.objectContaining({ lecture_id: LECTURE, course_id: COURSE, scope: 'Topic 3b', num_questions: 20 })]]);
  });

  it('from several lectures: the one with the most mistakes is chosen, and can be changed', async () => {
    lectures = [lectures[0], { id: id(2), name: 'Week 2', filename: 'b.pptx' }, { id: id(3), name: 'Old', filename: 'c.doc' }, { id: id(4), name: 'Never asked', filename: 'd.pdf' }];
    const FIRST = (first: string) => [first, 'right', 'right', 'right', 'right'];
    finished(1, FIRST('wrong'));
    finished(2, FIRST('right'));
    for (const n of [3, 4]) finished(n, FIRST('wrong'), { lecture_id: id(2) });
    for (const n of [5, 6, 7]) finished(n, FIRST('wrong'), { lecture_id: id(3) });
    for (const n of [8, 9, 10, 11]) finished(n, FIRST('wrong'), { lecture_id: id(99) }); // deleted
    const { user, router } = await open();
    const topics = await region('topics');
    // From more than one: no lecture is named.
    expect(await within(topics).findByText('Databases')).toBeInTheDocument();
    await user.click(test('Topic 1')!);
    const dialog = await screen.findByRole('dialog', { name: t('quiz.create.title') });
    expect(within(dialog).getByText('Week 2')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: '20' }));
    const change = () => within(dialog).getByRole('button', { name: t('quiz.create.otherLectureLabel') });
    await user.click(change());
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Week 2', 'Week 1']);
    expect(within(dialog).getByRole('button', { name: 'Week 2', current: true })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: t('quiz.new.back') }));
    expect(change()).toHaveFocus();
    await user.click(change());
    await user.click(within(dialog).getByRole('button', { name: 'Week 1' }));
    expect(within(dialog).getByText('Week 1')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: '20' })).toBeChecked(); // the other choices stay
    await user.click(within(dialog).getByRole('button', { name: t('quiz.create.submit') }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/quizzes\//));
    expect(db.state.created).toEqual([['scope', expect.objectContaining({ lecture_id: LECTURE, course_id: COURSE, scope: 'Topic 1', num_questions: 20 })]]);
  });

  it('an older service does not say which lecture: it is asked for, among those that were asked about', async () => {
    db.state.topicLectures = false;
    lectures = [lectures[0], { id: id(2), name: 'Week 2', filename: 'b.docx' }, { id: id(3), name: 'Old', filename: 'c.doc' }, { id: id(4), name: 'Never asked', filename: 'd.pdf' }];
    for (const n of [1, 2, 3]) finished(n, ['wrong', 'right', 'right', 'right', 'right'], { lecture_id: id(n) });
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: t('myProgress.topics.testLabel', { topic: 'Topic 1' }) }));
    const dialog = await screen.findByRole('dialog', { name: t('quiz.create.title') });
    expect(within(dialog).getByText(t('quiz.new.topicFrom'))).toBeInTheDocument();
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Week 1', 'Week 2']);
    await user.click(within(dialog).getByRole('button', { name: 'Week 2' }));
    expect(within(dialog).getByText('Topic 1')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('quiz.new.back') }));
    expect(within(dialog).getByRole('button', { name: 'Week 1' })).toBeInTheDocument();
  });

  it('no action for a file, an old Word lecture or a deleted course; never an id', async () => {
    lectures = [{ id: LECTURE, name: 'Old', filename: 'c.doc' }];
    const FIRST_WRONG = ['wrong', 'right', 'right', 'right', 'right'];
    const own = { lecture_id: null, course_id: null, source: 'FILE' as const, title: 'My notes' };
    const { quiz } = finished(1, FIRST_WRONG, own);
    for (let i = 0; i < 2; i++) db.attempt(quiz, FIRST_WRONG, true);
    for (const n of [4, 5, 6]) finished(n, ['right', 'wrong', 'right', 'right', 'right']);
    for (const n of [7, 8, 9]) finished(n, ['right', 'right', 'wrong', 'right', 'right'], { course_id: id(99), lecture_id: id(n) });
    await open();
    const topics = await region('topics');
    expect(await within(topics).findByText(t('myProgress.topics.fromFile', { name: 'My notes' }))).toBeInTheDocument();
    expect(within(topics).getByText('Old · Databases')).toBeInTheDocument();
    expect(within(topics).getByText(t('myProgress.deletedCourse'))).toBeInTheDocument();
    expect(within(topics).queryByRole('button', { name: /Topic/ })).not.toBeInTheDocument();
    expect(await within(await region('lectures')).findByText(t('myProgress.lectures.deletedAll'))).toBeInTheDocument();
    expect(screen.getByRole('main').textContent).not.toMatch(/[0-9a-f]{8}-/);
  });

  it('the line: pointing at it or the arrow keys choose a score; all of them as a list', async () => {
    const done = [1, 2, 3].map((n) => finished(n, Array.from({ length: 5 }, (_, i) => (i < n ? 'right' : 'wrong'))));
    const { user } = await open();
    const scores = await region('scores');
    const slider = await within(scores).findByRole('slider', { name: t('myProgress.scores.choose') });
    expect(within(scores).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['20%, Quiz 1, 1 October 2026', '40%, Quiz 2, 2 October 2026', '60%, Quiz 3, 3 October 2026']);
    const link = () => within(scores).getByRole('link');
    expect(link()).toHaveAttribute('href', `/quizzes/${done[2].quiz.quiz_id}/results/${done[2].attempt}`);
    fireEvent.change(slider, { target: { value: '1' } });
    expect(slider).toHaveAttribute('aria-valuetext', '40%, Quiz 2, 2 October 2026');
    expect(link()).toHaveAttribute('href', `/quizzes/${done[1].quiz.quiz_id}/results/${done[1].attempt}`);
    const chart = scores.querySelector<HTMLElement>('[data-chart]')!;
    chart.parentElement!.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
    fireEvent.pointerDown(chart, { clientX: 20 });
    expect(slider).toHaveValue('0');
    await user.click(link());
    expect(await screen.findByText(t('quiz.result.correct', { score: 1, total: 5 }))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('quiz.result.progress') })).toHaveAttribute('href', '/progress');
  });

  it('one result: a sentence instead of a line; too few answers to suggest anything', async () => {
    finished(1, ['right', 'wrong', 'wrong', 'wrong', 'right']);
    await open();
    expect(await screen.findByText(t('myProgress.scores.one', { percentage: 40, title: 'Quiz 1' }))).toBeInTheDocument();
    expect(await screen.findByText(t('myProgress.topics.few'))).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });

  it('nothing finished: one sentence and one button, to the first quiz or to those that wait', async () => {
    const { user } = await open();
    expect(await screen.findByRole('heading', { level: 2, name: t('myProgress.empty') })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getAllByRole('button')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: t('myProgress.first') }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('nothing finished, but there is a quiz: to the quizzes', async () => {
    db.state.quizzes.push(sampleQuiz('en'));
    await open();
    expect(await screen.findByRole('link', { name: t('myProgress.open') })).toHaveAttribute('href', '/quizzes');
  });

  it('one part fails: the others are there, and Retry brings it back', async () => {
    for (const n of [1, 2, 3]) finished(n, ['wrong', 'right', 'right', 'right', 'right']);
    refuse = ['review-topics', 'names'];
    const { user } = await open();
    const topics = await region('topics');
    await within(topics).findByText(t('myProgress.topics.loadError'), undefined, { timeout: 8000 });
    const byLecture = await region('lectures');
    await within(byLecture).findByText(t('myProgress.lectures.namesError'), undefined, { timeout: 8000 });
    expect(numbers()[0]).toBe('80%');
    expect(screen.getByRole('slider')).toBeInTheDocument();
    refuse = [];
    await user.click(within(topics).getByRole('button', { name: t('common.retry') }));
    expect(await within(topics).findByText('Topic 1')).toBeInTheDocument();
    refuse = ['progress'];
  });
  it('the results fail: what to review is still there', async () => {
    for (const n of [1, 2, 3]) finished(n, ['wrong', 'right', 'right', 'right', 'right']);
    refuse = ['progress'];
    await open();
    expect(await screen.findByText(t('myProgress.loadError'), undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(await within(await region('topics')).findByText('Topic 1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('myProgress.scores.title') })).not.toBeInTheDocument();
  });

  it('after a quiz is submitted the numbers are new', async () => {
    finished(1, ['right', 'wrong', 'wrong', 'wrong', 'wrong']);
    const next = { ...sampleQuiz('en', 2), title: 'Second' };
    db.state.quizzes.push(next);
    db.attempt(next, ['right', 'right', 'right', 'right', 'right']);
    const { user, router } = await open();
    await waitFor(() => expect(numbers()[0]).toBe('20%'));
    await router.navigate(`/quizzes/${next.quiz_id}`);
    await user.click(await screen.findByRole('button', { name: t('quiz.start.continue') }));
    await user.click(await screen.findByRole('button', { name: t('quiz.take.submit') }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('quiz.submit.confirm') }));
    await user.click(await screen.findByRole('link', { name: t('quiz.result.progress') }));
    await waitFor(() => expect(numbers()[0]).toBe('60%'));
  });
});
