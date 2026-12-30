import ar from '../src/features/home/locales/ar.json' with { type: 'json' };
import en from '../src/features/home/locales/en.json' with { type: 'json' };
import { samplePlan } from '../src/test/planServer';
import { localToday, mockPlans } from './planSupport';
import { fillProgress, mockQuizzes, sampleQuiz } from './quizSupport';
import { mockCourses, sampleCourses, type Lang, type MockApi } from './support';

export const homeTexts = { ar: ar.home, en: en.home } as const;

/** A normal day: a plan, a quiz that was begun and two new ones, four courses, some results. */
export function mockHome(api: MockApi, lang: Lang) {
  mockCourses(api, sampleCourses(lang));
  const plans = mockPlans(api, lang, [samplePlan(lang, localToday())]);
  const quizzes = mockQuizzes(api, [1, 2, 3].map((n) => ({ ...sampleQuiz(lang, n), created_at: new Date(Date.UTC(2026, 11, n)).toISOString() })));
  quizzes.quiz.attempt(quizzes.quiz.state.quizzes[0], ['right', 'wrong'], false);
  fillProgress(quizzes, lang, { lecture_id: '30000000-0000-4000-8000-000000000001', course_id: sampleCourses(lang)[0].course_id, lecture_name: sampleCourses(lang)[0].course_name });
  return { plans, quizzes };
}
