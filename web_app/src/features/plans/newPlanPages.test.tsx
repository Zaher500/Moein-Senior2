import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { makeCourse, makeLecture, seedCourses, seedLectures, setStoredStatus, storedLectures } from '../../test/msw/courses';
import { planHandlers } from '../../test/msw/plans';
import { server } from '../../test/msw/server';
import { jobId, makePlan, planId } from '../../test/planServer';
import { pickDate } from '../../test/pickDate';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import { takePlace } from '../../shared/lib/usePlace';
import { signOut } from '../auth/session';
import { readDraft, readMaking, writeDraft, writeMaking, type MakingPlan } from './deviceStorage';
import type { PlanDraft } from './draft';
import { addDays, dayOf } from './planDates';
import './newPlanChunk';

const t = i18n.t.bind(i18n);
const USER = 'user-1';
const today = dayOf(new Date());
const NEW = '/study-plans/new';

/** Two courses: "Databases" with four lectures, "Networks" with two. */
function seed() {
  const [databases, networks] = [makeCourse({ course_name: 'Databases' }), makeCourse({ course_name: 'Networks' })];
  seedCourses([databases, networks]);
  const lectures = [...[1, 2, 3, 4].map((n) => makeLecture(databases, { lecture_name: `DB ${n}` })), ...[1, 2].map((n) => makeLecture(networks, { lecture_name: `Net ${n}` }))];
  seedLectures(lectures);
  return { databases, networks, lectures };
}
type Seeded = ReturnType<typeof seed>;
/** Everything is chosen: the first two lectures of "Databases" and one of "Networks". */
const fullDraft = ({ databases, networks, lectures }: Seeded, change: Partial<PlanDraft> = {}): PlanDraft => {
  const pick = (...at: number[]) => at.map((i) => ({ id: lectures[i].lecture_id, name: lectures[i].lecture_name }));
  return {
    start: null,
    minutes: 90,
    courses: [
      { id: databases.course_id, name: 'Databases', lectures: pick(0, 1), exam: addDays(today, 10), level: 'beginner' },
      { id: networks.course_id, name: 'Networks', lectures: pick(4), exam: addDays(today, 20), level: 'intermediate' },
    ],
    ...change,
  };
};
const making = (change: Partial<MakingPlan> = {}): MakingPlan => ({ jobId: jobId(1), at: Date.now(), lectures: 3, start: today, courseIds: [], before: [], ...change });

async function open(path: string, before?: Parameters<typeof planHandlers>[1], plans: Parameters<typeof planHandlers>[0] = []) {
  const mock = planHandlers(plans, before);
  server.use(
    http.get('*/api/lectures/names/', ({ request }) => {
      const ids = new URL(request.url).searchParams.get('ids')!.split(',');
      return HttpResponse.json({ lectures: storedLectures().filter((lecture) => ids.includes(lecture.lecture_id)).map(({ lecture_id, lecture_name, course_id, course_name }) => ({ lecture_id, lecture_name, course_id, course_name })) });
    }),
    ...mock.handlers,
  );
  const app = await renderApp(path, { token: makeToken() });
  const sent = () => mock.calls.filter((call) => call === 'POST /api/study-plans/generate/').length;
  /** Asks again, as the page does by itself every few seconds. */
  const ask = () => act(() => app.queryClient.refetchQueries({ queryKey: ['plans', 'job'] }));
  return { ...app, ...mock, sent, ask, user: userEvent.setup() };
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const step = (name: 'lectures' | 'time' | 'review') => screen.findByRole('heading', { level: 2, name: t(`newPlan.${name}.title`) });
const path = (app: { router: { state: { location: { pathname: string; search: string } } } }) => app.router.state.location.pathname + app.router.state.location.search;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  takePlace('default');
});
afterEach(() => {
  act(() => signOut('manual')); // what is on its way belongs to the test before
  vi.useRealTimers();
});

describe('the three steps', () => {
  it('from the first lecture to the request: the server gets exactly what was chosen', async () => {
    const { databases, lectures } = seed();
    const app = await open(NEW);
    const { user, state } = app;
    await user.click(await button(/^Databases/));
    await user.click(await screen.findByRole('checkbox', { name: 'DB 1' }));
    await user.click(screen.getByRole('checkbox', { name: 'DB 3' }));
    expect(screen.getByText('2 of 20 lectures chosen')).toBeInTheDocument();
    await user.click(await button(t('newPlan.next')));
    await step('time');
    await pickDate(t('newPlan.time.exam'), addDays(today, 7));
    await user.click(screen.getByRole('radio', { name: '3 h' }));
    await user.click(screen.getByRole('radio', { name: t('newPlan.levels.advanced') }));
    await user.click(await button(t('newPlan.next')));
    await step('review');
    expect(screen.getByRole('main')).toHaveTextContent('DB 1');
    expect(screen.getByRole('main')).not.toHaveTextContent('DB 2');
    await user.click(await button(t('newPlan.create')));
    expect(await screen.findByRole('heading', { name: t('newPlan.waiting.title') })).toBeInTheDocument();
    expect(path(app)).toBe(`/study-plans/jobs/${jobId(1)}`);
    expect(state.jobs.map((job) => job.request)).toEqual([
      { start_date: today, daily_study_minutes: 180, courses: [{ course_id: databases.course_id, lecture_ids: [lectures[0].lecture_id, lectures[2].lecture_id], exam_date: addDays(today, 7), knowledge_level: 'advanced' }] },
    ]);
  });

  it('"Next" with something missing: says what, beside the field, and goes to it', async () => {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded, { courses: fullDraft(seeded).courses.map((course, i) => ({ ...course, exam: i ? '' : addDays(today, 3) })) }));
    const { user } = await open(NEW);
    await user.click(await button(t('newPlan.next')));
    await step('time');
    expect(document.querySelector('[aria-invalid="true"], [data-invalid]')).toBeNull(); // nothing is said before it is needed
    await user.click(await button(t('newPlan.next')));
    expect(await screen.findByText(t('newPlan.time.examProblems.missing'))).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Choose the exam date of .*Networks.*\.$/);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Exam date/ })[1]).toHaveFocus());
    await pickDate(t('newPlan.time.exam'), addDays(today, 1), 1);
    expect(screen.queryByRole('alert')).toBeNull();
    // The first day moves behind that exam, not behind the other one.
    await pickDate(t('newPlan.time.start'), addDays(today, 1));
    expect(screen.getByText(t('newPlan.time.examProblems.early'))).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/for .*Networks.* after the first day/);
    await pickDate(t('newPlan.time.exam'), addDays(today, 2), 1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('nothing chosen: "Next" says so, and the address of a later step does not skip it', async () => {
    seed();
    const { user } = await open(`${NEW}?step=3`);
    await step('lectures');
    await user.click(await button(t('newPlan.next')));
    expect(await screen.findByRole('alert')).toHaveTextContent(t('newPlan.missing.lectures'));
  });

  it('a daily time of one’s own: from 5 minutes to 24 hours', async () => {
    writeDraft(USER, fullDraft(seed()));
    const { user } = await open(`${NEW}?step=2`);
    await step('time');
    const [hours, minutes] = [screen.getByLabelText(t('studyPlans.daily.hours')), screen.getByLabelText(t('studyPlans.daily.minutes'))];
    expect([hours, minutes].map((field) => (field as HTMLInputElement).value)).toEqual(['1', '30']);
    expect(screen.getByText('1 h 30 min every day')).toBeInTheDocument();
    for (const [h, m, ok] of [['0', '4', false], ['', '٥', true], ['24', '0', true], ['24', '1', false]] as const) {
      await user.clear(hours);
      await user.clear(minutes);
      if (h) await user.type(hours, h);
      await user.type(minutes, m);
      expect(!!screen.queryByText(t('studyPlans.daily.range')), `${h}:${m}`).toBe(!ok);
    }
    await user.click(await button(t('newPlan.next')));
    await waitFor(() => expect(hours).toHaveAttribute('aria-invalid', 'true'));
  });

  it('"Edit" on the review goes there and back again with one press', async () => {
    writeDraft(USER, fullDraft(seed()));
    const app = await open(`${NEW}?step=3`);
    await app.user.click(await button(t('newPlan.review.editTime')));
    await step('time');
    await app.user.click(screen.getByRole('radio', { name: '4 h' }));
    await app.user.click(await button(t('newPlan.toReview')));
    await step('review');
    expect(screen.getByRole('main')).toHaveTextContent('4 h');
    expect(readDraft(USER)!.minutes).toBe(240);
  });
});

describe('which lectures', () => {
  it('only ready ones. The others say why; one that is being read can be chosen as soon as it is ready', async () => {
    const course = makeCourse({ course_name: 'Databases' });
    seedCourses([course]);
    const now = new Date().toISOString();
    const lectures = [
      makeLecture(course, { lecture_name: 'Ready' }),
      makeLecture(course, { lecture_name: 'Failed', summary_status: 'FAILED', created_at: now }),
      makeLecture(course, { lecture_name: 'Old', summary_status: 'PROCESSING', created_at: new Date(Date.now() - 60 * 60_000).toISOString() }),
      makeLecture(course, { lecture_name: 'New', summary_status: 'PENDING', created_at: now }),
    ];
    seedLectures(lectures);
    const { queryClient } = await open(NEW); // the only course is open already
    const box = (name: string) => screen.findByRole('checkbox', { name });
    expect(await box('Ready')).toBeEnabled();
    expect(await box('Failed')).toBeDisabled();
    expect(await box('Failed')).toHaveAccessibleDescription(t('newPlan.lectures.failed'));
    expect(screen.getByRole('link', { name: t('newPlan.lectures.toCourse') })).toHaveAttribute('href', `/courses/${course.course_id}`);
    for (const name of ['Old', 'New']) {
      expect(await box(name)).toBeDisabled();
      expect(await box(name)).toHaveAccessibleDescription(t('newPlan.lectures.reading'));
    }
    setStoredStatus(lectures[3].lecture_id, 'READY');
    await act(() => queryClient.refetchQueries({ queryKey: ['lectures'] }));
    await waitFor(async () => expect(await box('New')).toBeEnabled());
    expect(await box('New')).not.toHaveAccessibleDescription();
  });

  it('a course without lectures says so, and links to it', async () => {
    const course = makeCourse({ course_name: 'Databases' });
    seedCourses([course]);
    await open(NEW);
    expect(await screen.findByText(t('newPlan.lectures.empty'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('newPlan.lectures.toCourse') })).toHaveAttribute('href', `/courses/${course.course_id}`);
  });

  it('the line above the lectures takes no room without a button or a note', async () => {
    const [one, two] = [makeCourse({ course_name: 'One' }), makeCourse({ course_name: 'Two' })];
    seedCourses([one, two]);
    seedLectures([makeLecture(one, { lecture_name: 'Only' }), ...[1, 2].map((n) => makeLecture(two, { lecture_name: `Two ${n}` }))]);
    const { user } = await open(NEW);
    const line = async (name: string) => (await screen.findByRole('checkbox', { name })).closest('fieldset')!.querySelector('legend + div')!;
    await user.click(await button(/^One/));
    expect(await line('Only')).toHaveClass('h-0');
    await user.click(await button(/^Two/));
    expect(await line('Two 1')).toHaveClass('h-auto');
  });

  it('no courses at all: where to add one', async () => {
    await open(NEW);
    expect(await screen.findByRole('link', { name: t('newPlan.lectures.toCourses') })).toHaveAttribute('href', '/courses');
    expect(screen.queryByRole('button', { name: t('newPlan.next') })).not.toBeInTheDocument();
  });

  it('20 lectures at most: said before, and at the limit the others wait', async () => {
    const [big, other] = [makeCourse({ course_name: 'Big' }), makeCourse({ course_name: 'Other' })];
    seedCourses([big, other]);
    seedLectures([...Array.from({ length: 19 }, (_, i) => makeLecture(big, { lecture_name: `Big ${i + 1}` })), ...[1, 2].map((n) => makeLecture(other, { lecture_name: `Other ${n}` }))]);
    const { user } = await open(NEW);
    expect(await screen.findByText(t('newPlan.lectures.limits', { lectures: 20, courses: 10 }))).toBeInTheDocument();
    await user.click(await button(/^Big/));
    await user.click(await button(t('newPlan.lectures.all')));
    await user.click(await button(/^Other/));
    expect(await screen.findByText(t('newPlan.lectures.room', { count: 1 }))).toBeInTheDocument();
    await user.click(await screen.findByRole('checkbox', { name: 'Other 1' }));
    expect(await screen.findByRole('checkbox', { name: 'Other 2' })).toBeDisabled();
    expect(screen.getAllByText(t('newPlan.lectures.full', { max: 20 })).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('checkbox', { name: 'Big 1' }));
    expect(screen.getByRole('checkbox', { name: 'Other 2' })).toBeEnabled();
  });

  it('10 courses at most', async () => {
    const courses = Array.from({ length: 11 }, (_, i) => makeCourse({ course_name: `Course ${String(i + 1).padStart(2, '0')}` }));
    seedCourses(courses);
    seedLectures(courses.map((course) => makeLecture(course, { lecture_name: `of ${course.course_name}` })));
    writeDraft(USER, { start: null, minutes: 60, courses: storedLectures().slice(0, 10).map((lecture) => ({ id: lecture.course_id, name: lecture.course_name, lectures: [{ id: lecture.lecture_id, name: lecture.lecture_name }], exam: '', level: 'beginner' })) });
    const { user } = await open(NEW);
    await user.click(await button(/^Course 11/));
    expect(await screen.findByRole('checkbox', { name: 'of Course 11' })).toBeDisabled();
    expect(screen.getByText(t('newPlan.lectures.fullCourses', { max: 10 }))).toBeInTheDocument();
  });
});

describe('the choices are kept', () => {
  it('opened again: everything is there, and can be started over', async () => {
    writeDraft(USER, fullDraft(seed()));
    const { user } = await open(NEW);
    expect(await screen.findByText(t('newPlan.kept.title'))).toBeInTheDocument();
    expect(screen.getByText('3 of 20 lectures chosen')).toBeInTheDocument();
    await user.click(await button(t('newPlan.kept.startAgain')));
    expect(readDraft(USER)!.courses).toHaveLength(2); // it asks first
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('newPlan.kept.startAgain') }));
    expect(screen.queryByRole('button', { name: t('newPlan.kept.startAgain') })).toBeNull(); // nothing to clear any more
    expect(screen.queryByText(t('newPlan.kept.title'))).toBeNull();
    expect(screen.getByText('0 of 20 lectures chosen')).toBeInTheDocument();
    expect(readDraft(USER)).toBeNull();
  });

  it('"from last time" goes with the first change, and does not come back with Next or Back; "Start over" stays', async () => {
    writeDraft(USER, fullDraft(seed()));
    const { user } = await open(NEW);
    await screen.findByText(t('newPlan.kept.title'));
    await user.click(await button(/^Databases/));
    await user.click(await screen.findByRole('checkbox', { name: 'DB 3' }));
    const gone = () => expect(screen.queryByText(t('newPlan.kept.title'))).toBeNull();
    gone();
    await user.click(await button(t('newPlan.next')));
    await step('time');
    gone();
    expect(await button(t('newPlan.kept.startAgain'))).toBeEnabled();
    await user.click(await button(t('newPlan.back')));
    await step('lectures');
    gone();
  });

  it('opened again on a later step: said there, until Back', async () => {
    writeDraft(USER, fullDraft(seed()));
    const { user } = await open(`${NEW}?step=2`);
    await step('time');
    expect(screen.getByText(t('newPlan.kept.title'))).toBeInTheDocument();
    await user.click(await button(t('newPlan.back')));
    await step('lectures');
    expect(screen.queryByText(t('newPlan.kept.title'))).toBeNull();
  });

  it('it also goes when "Next" finds something missing', async () => {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded, { courses: fullDraft(seeded).courses.map((course) => ({ ...course, exam: '' })) }));
    const { user } = await open(`${NEW}?step=2`);
    await screen.findByText(t('newPlan.kept.title'));
    await user.click(await button(t('newPlan.next')));
    expect(screen.queryByText(t('newPlan.kept.title'))).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/Databases/);
  });

  it('a lecture was deleted meanwhile: said once, and the rest stays', async () => {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded, { courses: [...fullDraft(seeded).courses.slice(0, 1).map((course) => ({ ...course, lectures: [...course.lectures, { id: jobId(99), name: 'Gone' }] }))] }));
    await open(NEW);
    expect(await screen.findByText(/Gone.* was deleted/)).toBeInTheDocument();
    expect(screen.getByText('2 of 20 lectures chosen')).toBeInTheDocument();
  });

  it('kept from before: a lecture that is not ready is taken out and named; one that is ready by now stays', async () => {
    const seeded = seed();
    const kept = fullDraft(seeded);
    setStoredStatus(seeded.lectures[0].lecture_id, 'FAILED');
    setStoredStatus(seeded.lectures[4].lecture_id, 'PROCESSING');
    writeDraft(USER, kept);
    await open(`${NEW}?step=3`);
    expect(await screen.findByText(/^2 lectures aren't ready.*DB 1.*Net 1/)).toBeInTheDocument();
    expect(readDraft(USER)!.courses.map((course) => course.lectures.map((lecture) => lecture.name))).toEqual([['DB 2']]);
  });

  it('the course of a kept lecture was deleted: its lectures too', async () => {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded));
    seedCourses([seeded.databases]);
    seedLectures(seeded.lectures.slice(0, 4));
    await open(NEW);
    expect(await screen.findByText(/Net 1.* was deleted/)).toBeInTheDocument();
    expect(screen.getByText('2 of 20 lectures chosen')).toBeInTheDocument();
  });

  it('logging out removes the choices, not the plan that is being made', async () => {
    writeDraft(USER, fullDraft(seed()));
    writeMaking(USER, making());
    const { logOut } = await import('../auth/logOut');
    await open('/settings');
    await act(() => logOut());
    expect(readDraft(USER)).toBeNull();
    expect(readMaking(USER)).toMatchObject({ jobId: jobId(1) });
  });
});

describe('creating', () => {
  const review = `${NEW}?step=3`;
  const refuse = (status: number, body: object) => (call: string) => (call.startsWith('POST') ? HttpResponse.json(body, { status }) : undefined);

  it('pressed twice: one request', async () => {
    writeDraft(USER, fullDraft(seed()));
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const { user, sent } = await open(review, (call) => (call.startsWith('POST') ? held : undefined));
    const create = await button(t('newPlan.create'));
    await user.dblClick(create);
    await waitFor(() => expect(sent()).toBe(1));
    fireEvent.click(create);
    release();
    await screen.findByRole('heading', { name: t('newPlan.waiting.title') });
    expect(sent()).toBe(1);
  });

  it('another tab has just asked for one: this one waits with it', async () => {
    writeDraft(USER, fullDraft(seed()));
    const app = await open(review, (call) => {
      if (call === 'GET /api/study-plans/') writeMaking(USER, making({ jobId: jobId(5) }));
    });
    await app.user.click(await button(t('newPlan.create')));
    await waitFor(() => expect(path(app)).toBe(`/study-plans/jobs/${jobId(5)}`));
    expect(app.sent()).toBe(0);
  });

  it('the browser keeps nothing (storage is blocked): the waiting page still opens', async () => {
    seed();
    const { user } = await open(NEW);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await user.click(await button(/^Databases/));
    await user.click(await screen.findByRole('checkbox', { name: 'DB 1' }));
    await user.click(await button(t('newPlan.next')));
    await step('time');
    await pickDate(t('newPlan.time.exam'), addDays(today, 7));
    await user.click(await button(t('newPlan.next')));
    await user.click(await button(t('newPlan.create')));
    expect(await screen.findByRole('heading', { name: t('newPlan.waiting.title') })).toBeInTheDocument();
    vi.restoreAllMocks();
    writeMaking(USER, null);
    writeDraft(USER, null);
  });

  it('a lecture is not ready, and then another one: left out with one press each, everything else stays', async () => {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded));
    const { user, state, sent } = await open(review);
    state.notReady.push(seeded.lectures[0].lecture_id, seeded.lectures[4].lecture_id);
    await user.click(await button(t('newPlan.create')));
    const said = async (name: string) => expect((await screen.findByText(t('newPlan.notReady.text'))).nextElementSibling).toHaveTextContent(new RegExp(`^${name}$`));
    await said('DB 1');
    await user.click(await button(t('newPlan.notReady.without')));
    await waitFor(() => said('Net 1'));
    await user.click(await button(t('newPlan.notReady.without')));
    await screen.findByRole('heading', { name: t('newPlan.waiting.title') });
    expect(sent()).toBe(3);
    expect(state.jobs[0].request).toMatchObject({ daily_study_minutes: 90, courses: [{ lecture_ids: [seeded.lectures[1].lecture_id], exam_date: addDays(today, 10), knowledge_level: 'beginner' }] });
  });

  it('the only lecture is not ready: choose others', async () => {
    const seeded = seed();
    const [first] = fullDraft(seeded).courses;
    writeDraft(USER, fullDraft(seeded, { courses: [{ ...first, lectures: first.lectures.slice(0, 1) }] }));
    const { user, state } = await open(review);
    state.notReady.push(seeded.lectures[0].lecture_id);
    await user.click(await button(t('newPlan.create')));
    await user.click(await button(t('newPlan.notReady.others')));
    await step('lectures');
    expect(readDraft(USER)!.courses[0].exam).toBe(addDays(today, 10));
  });

  it.each([
    ['refused', 400, { error: 'no' }, 'refused'],
    ['nothing was made', 503, { error: 'Unable to prepare study plan job' }, 'refused'],
  ] as const)('%s: says so, and the choices stay', async (_, status, body, problem) => {
    writeDraft(USER, fullDraft(seed()));
    const { user, sent } = await open(review, refuse(status, body));
    await user.click(await button(t('newPlan.create')));
    expect(await screen.findByText(t(`newPlan.problems.${problem}`))).toBeInTheDocument();
    expect(sent()).toBe(1);
    expect(readMaking(USER)).toBeNull();
    expect(readDraft(USER)!.courses).toHaveLength(2);
  });

  it('no connection before it was sent: nothing was sent, and it says so', async () => {
    writeDraft(USER, fullDraft(seed()));
    const { user, sent } = await open(review, (call) => (call === 'GET /api/study-plans/' ? HttpResponse.error() : undefined));
    await user.click(await button(t('newPlan.create')));
    expect(await screen.findByText(t('newPlan.problems.notSent'), {}, { timeout: 5000 })).toBeInTheDocument();
    expect(sent()).toBe(0);
  });

  it('503 with a job id: the server has it, so the waiting page opens', async () => {
    writeDraft(USER, fullDraft(seed()));
    const app = await open(review, refuse(503, { error: 'Unable to publish study plan job', job_id: jobId(7) }));
    await app.user.click(await button(t('newPlan.create')));
    await waitFor(() => expect(path(app)).toBe(`/study-plans/jobs/${jobId(7)}`));
  });

  it.each([
    ['no answer', () => HttpResponse.error()],
    ['the gateway gave up', () => HttpResponse.json({ error: 'Gateway error' }, { status: 500 })],
  ])('%s: not sure, never sent again by itself, and the plan opens when it is there', async (_, reply) => {
    writeDraft(USER, fullDraft(seed()));
    let lose = true;
    const app = await open(review, (call) => {
      if (!call.startsWith('POST') || !lose) return;
      lose = false;
      return reply();
    });
    await app.user.click(await button(t('newPlan.create')));
    expect(await screen.findByRole('heading', { name: t('newPlan.waiting.titleLost') })).toBeInTheDocument();
    expect(path(app)).toBe('/study-plans/jobs/last');
    expect(app.sent()).toBe(1);
    // It had arrived after all.
    const { courseIds, start } = readMaking(USER)!;
    app.handle('POST', '/api/study-plans/generate/', { start_date: start, daily_study_minutes: 90, courses: courseIds.map((course_id, i) => ({ course_id, lecture_ids: [planId(50 + i)], exam_date: addDays(today, 10), knowledge_level: 'beginner' })) });
    app.finish();
    await app.ask();
    await waitFor(() => expect(path(app)).toBe(`/study-plans/${planId(100)}`), { timeout: 3000 });
    expect(app.sent()).toBe(1);
    expect([readMaking(USER), readDraft(USER)]).toEqual([null, null]);
  });
});

describe('waiting', () => {
  const page = `/study-plans/jobs/${jobId(1)}`;
  const ago = (minutes: number) => Date.now() - minutes * 60_000;
  /** A plan was asked for `minutes` ago, with these choices. */
  async function wait(minutes = 0, at = page) {
    const seeded = seed();
    writeDraft(USER, fullDraft(seeded));
    writeMaking(USER, making({ at: ago(minutes) }));
    const app = await open(at);
    app.handle('POST', '/api/study-plans/generate/', { start_date: today, daily_study_minutes: 90, courses: [{ course_id: seeded.databases.course_id, lecture_ids: [seeded.lectures[0].lecture_id], exam_date: addDays(today, 10), knowledge_level: 'beginner' }] });
    app.state.names.set(seeded.databases.course_id, 'Databases');
    await app.ask();
    return { ...app, job: app.state.jobs[0] };
  }

  it('only what the server says; a status nobody knows is still waiting', async () => {
    const { job, ask } = await wait();
    const current = () => document.querySelector('[aria-current="step"]')?.textContent;
    await waitFor(() => expect(current()).toContain(t('newPlan.waiting.steps.sent')));
    for (const status of ['processing', 'retry_pending']) {
      job.status = status;
      await ask();
      await waitFor(() => expect(current()).toContain(t('newPlan.waiting.steps.making')));
    }
    job.status = 'something_new';
    await ask();
    expect(await screen.findByRole('heading', { name: t('newPlan.waiting.title') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('newPlan.waiting.again') })).toBeNull();
  });

  it('ready: the plan opens by itself, and the choices are gone', async () => {
    const app = await wait();
    app.finish();
    await app.ask();
    expect(await screen.findByRole('heading', { name: t('newPlan.waiting.titleReady') })).toBeInTheDocument();
    await waitFor(() => expect(path(app)).toBe(`/study-plans/${planId(100)}`), { timeout: 3000 });
    expect(await screen.findByText('Topic 1')).toBeInTheDocument();
    expect(readDraft(USER)).toBeNull();
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  it('late after 3 minutes and one for each lecture; "Create it again" only after half an hour, with what may happen', async () => {
    await wait(5);
    expect(await screen.findByText(t('newPlan.waiting.received'))).toBeInTheDocument();
    act(() => writeMaking(USER, making({ at: ago(7) })));
    expect(await screen.findByText(t('newPlan.waiting.late'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('newPlan.waiting.again') })).toBeNull();
    act(() => writeMaking(USER, making({ at: ago(31) })));
    expect(await screen.findByText(t('newPlan.waiting.stuck'))).toBeInTheDocument();
    expect(await button(t('newPlan.waiting.again'))).toBeInTheDocument();
  });

  it('"Create it again": one request, and the page of the new one', async () => {
    const app = await wait(31);
    await app.user.click(await button(t('newPlan.waiting.again')));
    await waitFor(() => expect(path(app)).toBe(`/study-plans/jobs/${jobId(2)}`));
    expect(app.sent()).toBe(1);
    expect(app.state.jobs[1].request.courses).toHaveLength(2);
  });

  it('the list shows it, and there is no second one meanwhile', async () => {
    const app = await wait(1, '/study-plans');
    expect(await screen.findByRole('link', { name: new RegExp(t('studyPlans.making.title')) })).toHaveAttribute('href', page);
    expect(screen.queryByRole('link', { name: t('studyPlans.empty.first') })).toBeNull();
    await act(() => app.router.navigate(NEW));
    await waitFor(() => expect(path(app)).toBe(page));
  });

  it('on any other page: a toast says once that it is ready, and opens it', async () => {
    const app = await wait(1, '/settings');
    app.finish();
    await app.ask();
    expect(await screen.findByText(t('newPlan.watch.ready'))).toBeInTheDocument();
    expect(readDraft(USER)).toBeNull();
    await app.user.click(await button(t('newPlan.watch.open')));
    await waitFor(() => expect(path(app)).toBe(`/study-plans/${planId(100)}`));
  });

  it('failed: says so in a toast, stays on the list, and one press tries again with the same choices', async () => {
    const app = await wait(1, '/study-plans');
    Object.assign(app.job, { status: 'failed', error: 'generation_failed' });
    await app.ask();
    expect(await screen.findByText(t('newPlan.watch.failed'))).toBeInTheDocument();
    await app.user.click(await screen.findByRole('link', { name: new RegExp(t('studyPlans.making.over')) }));
    expect(await screen.findByRole('heading', { name: t('newPlan.failed.title') })).toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveTextContent('generation_failed');
    await app.user.click(await button(t('common.retry')));
    await waitFor(() => expect(path(app)).toBe(`/study-plans/jobs/${jobId(2)}`));
    expect(app.sent()).toBe(1);
  });

  it('an old page of a failed plan does not offer the choices of a newer one', async () => {
    const app = await wait(1);
    Object.assign(app.job, { status: 'failed', error: 'x' });
    act(() => writeMaking(USER, making({ jobId: jobId(9) })));
    await act(() => app.router.navigate('/study-plans'));
    await act(() => app.router.navigate(page));
    expect(await screen.findByText(t('newPlan.failed.bodyGone'))).toBeInTheDocument();
    await app.user.click(await button(t('common.retry')));
    expect(app.sent()).toBe(0);
  });

  it('the plan was deleted already: a calm word, and no toast elsewhere', async () => {
    const app = await wait();
    app.finish();
    app.state.plans.length = 0;
    await app.ask();
    expect(await screen.findByRole('heading', { name: t('newPlan.job.deleted') })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t('studyPlans.new') })).toHaveAttribute('href', NEW);
    expect(readMaking(USER)).toBeNull();
  });

  it('a plan the server does not know, and an address that is none', async () => {
    const { router } = await open(`/study-plans/jobs/${jobId(40)}`);
    expect(await screen.findByRole('heading', { name: t('newPlan.job.missing') })).toBeInTheDocument();
    await act(() => router.navigate('/study-plans/jobs/abc'));
    expect(await screen.findByRole('heading', { name: t('newPlan.job.missing') })).toBeInTheDocument();
  });

  describe('not enough time', () => {
    const check = (days: number, required: number, missing: number) => ({ exam_date: addDays(today, days), required_minutes: required, available_minutes: required - missing, missing_minutes: missing });
    async function short(...checks: Array<ReturnType<typeof check>>) {
      const app = await wait();
      Object.assign(app.job, { status: 'insufficient_time', deadline_checks: checks });
      await app.ask();
      await screen.findByRole('heading', { name: t('newPlan.noTime.title') });
      const ways = within(screen.getByRole('region', { name: t('newPlan.noTime.ways') })).getAllByRole('button').map((way) => way.textContent!);
      return { ...app, ways };
    }

    it('how much is missing before each exam, and the daily time that is enough, taken over with one press', async () => {
      const app = await short(check(10, 1401, 501), check(20, 2000, 200));
      expect(screen.getByText('8 h 21 min short').closest('li')).toHaveTextContent('Databases');
      expect(screen.queryByText('3 h 20 min short')).toBeNull(); // less than before the first one: not missing again
      expect(app.ways[0]).toContain('2 h 25 min every day'); // 1401 / 10 days = 140.1
      await app.user.click(await button(/2 h 25 min every day/));
      await step('time');
      expect(screen.getByLabelText(t('studyPlans.daily.hours'))).toHaveValue('2');
      expect(screen.getByLabelText(t('studyPlans.daily.minutes'))).toHaveValue('25');
      expect(readDraft(USER)!.courses.map((course) => course.lectures.length)).toEqual([2, 1]);
      await app.user.click(await button(t('newPlan.next')));
      await app.user.click(await button(t('newPlan.create')));
      await waitFor(() => expect(app.state.jobs[1]?.request.daily_study_minutes).toBe(145));
    });

    it('more than 6 hours a day: fewer lectures come first, and it says that it is a lot', async () => {
      const { ways, user } = await short(check(10, 3700, 2800));
      expect(ways[0]).toContain(t('newPlan.noTime.fewer'));
      expect(ways.at(-1)).toContain('6 h 10 min every day');
      expect(ways.at(-1)).toContain(t('newPlan.noTime.dailyLong'));
      await user.click(await button(new RegExp(t('newPlan.noTime.fewer'))));
      await step('lectures');
      expect(screen.getByText('3 of 20 lectures chosen')).toBeInTheDocument();
    });

    it('no day is long enough: a daily time is not offered', async () => {
      const { ways } = await short(check(10, 14_401, 13_501));
      expect(ways).toHaveLength(2);
      expect(ways.join()).not.toContain('every day');
    });
  });
});

it('a new plan is one of the plans: the menu entry stays marked, and the list has the button', async () => {
  seed();
  const { user, router } = await open('/study-plans', undefined, [makePlan({ today, courses: [['A', 5]], tasks: [{ day: 0 }] })]);
  await user.click(await screen.findByRole('link', { name: t('studyPlans.new') }));
  await step('lectures');
  expect(router.state.location.pathname).toBe(NEW);
  expect(screen.getByRole('link', { name: t('nav.studyPlans') })).toHaveAttribute('aria-current', 'page');
});
