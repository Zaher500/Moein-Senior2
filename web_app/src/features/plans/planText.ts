import { useTranslation } from 'react-i18next';
import type { PlanTask } from './api';
import { daysBetween } from './planDates';
import { pageRanges, type ListedExam, type Part } from './planProgress';

/** A name of a plan has room for so many courses. */
const NAMED = 2;

/** The texts that need a little work: how long, how many days left, what a task is called. */
export function usePlanText() {
  const { t } = useTranslation();
  const duration = (total: number) => {
    const [hours, minutes] = [Math.floor(total / 60), total % 60];
    const [inHours, inMinutes] = [t('studyPlans.time.hours', { count: hours }), t('studyPlans.time.minutes', { count: minutes })];
    if (!hours) return inMinutes;
    return minutes ? t('studyPlans.time.both', { hours: inHours, minutes: inMinutes }) : inHours;
  };
  /** Each name keeps its own direction. */
  const names = (exams: ReadonlyArray<Pick<ListedExam, 'name'>>) => exams.map(({ name }) => `\u2068${name || t('studyPlans.unnamed')}\u2069`).join(t('studyPlans.comma'));
  return {
    duration,
    courses: names,
    /** What a plan is called in a message: a plan has no name of its own. */
    planName: (exams: readonly ListedExam[]) => (exams.length <= NAMED + 1 ? names(exams) : t('studyPlans.namedMore', { names: names(exams.slice(0, NAMED)), count: exams.length - NAMED })),
    /** "today", "tomorrow", "in 5 days", "over" */
    daysLeft: (day: string, today: string) => (day < today ? t('studyPlans.exams.past') : t('studyPlans.exams.in', { count: daysBetween(today, day) })),
    taskTitle: (task: PlanTask) => (task.type === 'review' ? t('studyPlans.task.review') : task.topic),
    taskFacts: (task: PlanTask, part?: Part) => {
      const pages = pageRanges(task.page_numbers);
      return [
        duration(task.duration_minutes),
        // Each range reads left to right ("5–7"), the list of them as the page does.
        pages.length > 0 && t(/^\d+$/.test(pages.join()) ? 'studyPlans.task.page' : 'studyPlans.task.pages', { pages: pages.map((range) => `\u2066${range}\u2069`).join(t('studyPlans.comma')) }),
        part && t('studyPlans.task.part', { ...part }),
      ];
    },
  };
}
