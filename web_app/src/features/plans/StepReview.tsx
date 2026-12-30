import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../shared/ui/Button';
import { lecturesIn, startOf, type PlanDraft } from './draft';
import { CARD_CLASS, Facts } from './PlanFrame';
import { formatDay } from './planDates';
import { usePlanText } from './planText';

interface StepReviewProps {
  draft: PlanDraft;
  today: string;
  busy: boolean;
  onEdit: (step: 1 | 2) => void;
}

/** Everything written out, each part with a way back to it. */
export function StepReview({ draft, today, busy, onEdit }: StepReviewProps) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  const start = startOf(draft, today);
  const written = (date: string) => formatDay(date, i18n.language, 'weekday');
  const part = (title: string, step: 1 | 2, label: string, children: ReactNode) => (
    <section aria-label={title} className={CARD_CLASS}>
      <div className="flex min-h-14 items-center justify-between gap-4 border-b border-outline-variant px-4 sm:px-6">
        <h3 className="font-headline text-title-md text-on-surface">{title}</h3>
        <Button variant="ghost" size="sm" icon="edit" className="-me-3 min-h-11 shrink-0" aria-label={label} disabled={busy} onClick={() => onEdit(step)}>
          {t('newPlan.review.edit')}
        </Button>
      </div>
      {children}
    </section>
  );
  return (
    <>
      <div>
        <h2 tabIndex={-1} className="font-headline text-headline-md text-on-surface outline-none">
          {t('newPlan.review.title')}
        </h2>
        <p className="mt-1 text-body-lg text-on-surface-variant">{t('newPlan.review.body')}</p>
      </div>
      {part(
        t('newPlan.review.time'),
        2,
        t('newPlan.review.editTime'),
        <div className="px-4 sm:px-6">
          <dl className="grid gap-3 py-4 text-body-lg text-on-surface sm:grid-cols-2">
            <div>
              <dt className="text-body-md text-on-surface-variant">{t('newPlan.time.start')}</dt>
              <dd>{start === today ? t('newPlan.time.today', { date: written(start) }) : written(start)}</dd>
            </div>
            <div>
              <dt className="text-body-md text-on-surface-variant">{t('newPlan.review.daily')}</dt>
              <dd>{text.duration(draft.minutes)}</dd>
            </div>
          </dl>
          <ul className="divide-y divide-outline-variant border-t border-outline-variant">
            {draft.courses.map((course) => (
              <li key={course.id} className="py-3">
                <p className="text-body-lg text-on-surface [overflow-wrap:anywhere]">{t('studyPlans.exams.on', { course: `\u2068${course.name}\u2069` })}</p>
                <Facts facts={[written(course.exam), text.daysLeft(course.exam, today), t(`newPlan.levels.${course.level}`)]} />
              </li>
            ))}
          </ul>
        </div>,
      )}
      {part(
        t('newPlan.review.lectures', { total: lecturesIn(draft) }),
        1,
        t('newPlan.review.editLectures'),
        <ul className="divide-y divide-outline-variant">
          {draft.courses.map((course) => (
            <li key={course.id} data-course={course.id} className="px-4 py-3 sm:px-6">
              <h4 className="text-body-lg font-medium text-on-surface [overflow-wrap:anywhere]">
                <bdi>{course.name}</bdi>
              </h4>
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-body-md text-on-surface marker:text-on-surface-variant">
                {course.lectures.map((lecture) => (
                  <li key={lecture.id} className="[overflow-wrap:anywhere]">
                    <bdi>{lecture.name}</bdi>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>,
      )}
    </>
  );
}
