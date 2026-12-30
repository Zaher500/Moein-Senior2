import { describe, expect, it } from 'vitest';
import { chooseLectures, enoughMinutes, firstOpenStep, firstProblem, NEW_DRAFT, requestOf, timeProblems, withKnownLectures, withoutLecture, withoutPastDates, type PlanDraft } from './draft';
import { againAfter, holdsBack, lateAfter } from './making';
import { madeBy } from './makePlan';
import { stateOf } from './newPlanApi';

const today = '2026-12-29';
const lecture = (id: string) => ({ id, name: id.toUpperCase() });
const draft = (change: Partial<PlanDraft> = {}): PlanDraft => ({
  start: null,
  minutes: 120,
  courses: [
    { id: 'c1', name: 'One', lectures: [lecture('a'), lecture('b')], exam: '2027-01-05', level: 'beginner' },
    { id: 'c2', name: 'Two', lectures: [lecture('c')], exam: '2027-01-10', level: 'advanced' },
  ],
  ...change,
});

describe('the choices', () => {
  it('a course comes with its first lecture, keeps its exam while it has one, and goes with the last', () => {
    const first = chooseLectures(NEW_DRAFT, { id: 'c1', name: 'One' }, [lecture('a')]);
    expect(first.courses).toEqual([{ id: 'c1', name: 'One', lectures: [lecture('a')], exam: '', level: 'intermediate' }]);
    expect(chooseLectures(draft(), { id: 'c1', name: 'One' }, [lecture('b')]).courses[0]).toMatchObject({ exam: '2027-01-05', level: 'beginner', lectures: [lecture('b')] });
    expect(chooseLectures(draft(), { id: 'c1', name: 'One' }, []).courses.map((course) => course.id)).toEqual(['c2']);
    expect(withoutLecture(draft(), 'c').courses.map((course) => course.id)).toEqual(['c1']);
  });

  it('lectures that are not ready are taken out, and told apart from deleted ones', () => {
    const found = [['a', 'READY'], ['b', 'PROCESSING'], ['c', 'FAILED']].map(([lecture_id, summary_status]) => ({ lecture_id, lecture_name: lecture_id.toUpperCase(), summary_status, created_at: '' }));
    const now = withKnownLectures(draft(), ['a', 'b', 'c', 'gone'], found);
    expect([now.notReady, now.deleted]).toEqual([['B', 'C'], []]);
    expect(now.draft.courses.flatMap((course) => course.lectures.map((one) => one.id))).toEqual(['a']);
  });

  it('deleted lectures are taken out, new names are taken over', () => {
    const found = [{ lecture_id: 'a', lecture_name: 'New name', summary_status: 'READY', created_at: '' }];
    const now = withKnownLectures(draft(), ['a', 'c'], found);
    expect(now.deleted).toEqual(['C']);
    expect(now.draft.courses).toHaveLength(1);
    expect(now.draft.courses[0].lectures).toEqual([{ id: 'a', name: 'New name' }, lecture('b')]); // b was not asked for
  });

  it('dates that are over are to be chosen again; the others stay', () => {
    expect(withoutPastDates(draft(), today)).toStrictEqual(draft());
    const later = withoutPastDates(draft({ start: '2026-12-30' }), '2027-01-05');
    expect(later.start).toBeNull();
    expect(later.courses.map((course) => course.exam)).toEqual(['', '2027-01-10']); // an exam today is too late for a plan
  });

  it('what is missing, and on which step', () => {
    expect(firstOpenStep(NEW_DRAFT, today)).toBe(1);
    expect(firstOpenStep(draft(), today)).toBe(3);
    const problems = (change: Partial<PlanDraft>) => timeProblems(draft(change), today);
    expect(problems({ start: '2026-12-28' })?.start).toBe('past');
    expect(problems({ start: '' })?.start).toBe('missing');
    for (const minutes of [0, 4, 1441, 7.5]) expect(problems({ minutes })?.minutes).toBe('range');
    for (const minutes of [5, 1440]) expect(problems({ minutes })).toBeNull();
    const early = problems({ start: '2027-01-05' })!;
    expect([...early.exams]).toEqual([['c1', 'early']]); // the exam must be after the first day, not on it
    expect(firstOpenStep(draft({ start: '2027-01-05' }), today)).toBe(2);
  });

  it('several things are missing: the first one on the page is named', () => {
    const first = (change: Partial<PlanDraft>) => {
      const now = draft(change);
      return firstProblem(timeProblems(now, today)!, now);
    };
    const noExams = draft().courses.map((course) => ({ ...course, exam: '' }));
    expect(first({ start: '2026-12-01', minutes: 0, courses: noExams })).toEqual({ text: 'startPast' });
    expect(first({ start: '', courses: noExams })).toEqual({ text: 'start' });
    expect(first({ minutes: 0, courses: noExams })).toEqual({ text: 'minutes' });
    expect(first({ courses: noExams })).toEqual({ text: 'exam', name: 'One' });
    expect(first({ courses: [draft().courses[0], noExams[1]] })).toEqual({ text: 'exam', name: 'Two' });
    expect(first({ start: '2027-01-05' })).toEqual({ text: 'examEarly', name: 'One' });
  });

  it('the request is what the server expects', () => {
    expect(requestOf(draft(), today)).toEqual({
      start_date: today,
      daily_study_minutes: 120,
      courses: [
        { course_id: 'c1', lecture_ids: ['a', 'b'], exam_date: '2027-01-05', knowledge_level: 'beginner' },
        { course_id: 'c2', lecture_ids: ['c'], exam_date: '2027-01-10', knowledge_level: 'advanced' },
      ],
    });
  });
});

describe('the daily time that is enough', () => {
  const check = (exam_date: string, required_minutes: number) => ({ exam_date, required_minutes, available_minutes: 0, missing_minutes: 1 });
  it.each([
    ['the hardest exam decides', [check('2027-01-01', 300), check('2027-01-08', 400)], 100],
    ['rounded up to 5 minutes', [check('2027-01-05', 701)], 105], // 100.1 a day
    ['never under 5', [check('2027-01-28', 10)], 5],
    ['a day is exactly long enough', [check('2026-12-30', 1440)], 1440],
    ['no day is long enough', [check('2026-12-30', 1441)], null],
    ['the exam is not ahead any more', [check(today, 60)], null],
    ['nothing is known', [], null],
  ])('%s', (_, checks, minutes) => {
    expect(enoughMinutes(checks, today)).toBe(minutes);
  });
});

describe('a plan that is being made', () => {
  const making = { at: Date.now(), lectures: 3, start: today, courseIds: ['c1', 'c2'], before: ['old'] };
  const plan = (plan_id: string, start_date = today, ids = ['c2', 'c1']) => ({ plan_id, start_date, created_at: '', progress: {} as never, courses: ids.map((course_id) => ({ course_id, course_name: null, exam_date: '' })) });

  it('a lost request is found by what it asked for, and never in a plan from before', () => {
    expect(madeBy(making, [plan('other', '2026-12-30'), plan('less', today, ['c1']), plan('new'), plan('old')])).toBe('new');
    expect(madeBy(making, [plan('old')])).toBeUndefined();
  });

  it('it holds a second one back for half an hour; not when it is over, or long lost', () => {
    const ago = (minutes: number, more = {}) => holdsBack({ ...making, jobId: 'j', at: Date.now() - minutes * 60_000, ...more });
    expect([ago(29), ago(31), ago(1, { over: true }), ago(5, { jobId: undefined }), ago(7, { jobId: undefined }), holdsBack(null)]).toEqual([true, false, false, true, false, false]);
    expect(lateAfter(20)).toBeLessThan(againAfter({ jobId: 'j', lectures: 20 }));
  });
});

it('which lectures can be chosen: only ready ones, however old the others are', () => {
  expect(['READY', 'PROCESSING', 'PENDING', 'FAILED', 'SOMETHING_NEW'].map(stateOf)).toEqual(['ready', 'reading', 'reading', 'failed', 'reading']);
});
