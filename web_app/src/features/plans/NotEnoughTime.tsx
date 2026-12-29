import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { enoughMinutes, type PlanDraft } from './draft';
import type { DeadlineCheck } from './newPlanApi';
import { CARD_CLASS } from './PlanFrame';
import { formatDay } from './planDates';
import { LONG_DAY_MINUTES, shortExams } from './planTime';
import { usePlanText } from './planText';

interface NotEnoughTimeProps {
  checks: DeadlineCheck[];
  /** The start of the plan that was asked for. */
  start: string | undefined;
  draft: PlanDraft | null;
  today: string;
  /** To a step, with every choice as it was. */
  onChoose: (step: 1 | 2) => void;
  /** The same, with another daily time. */
  onMinutes: (minutes: number) => void;
}

/** How much is missing before each exam, and what would help: the way that is most likely to work comes first. */
export function NotEnoughTime({ checks, start, draft, today, onChoose, onMinutes }: NotEnoughTimeProps) {
  const { t, i18n } = useTranslation();
  const text = usePlanText();
  // It would start today at the earliest, whatever was asked for.
  const from = start && start > today ? start : today;
  const enough = enoughMinutes(checks, from);
  const long = enough !== null && enough > LONG_DAY_MINUTES;
  const names = (date: string) => draft?.courses.filter((course) => course.exam === date).map((course) => `\u2068${course.name}\u2069`).join(t('studyPlans.comma'));

  const moreTime = enough !== null && (
    <Way
      key="time"
      icon="calendarToday"
      first={!long}
      title={t('newPlan.noTime.daily', { time: text.duration(enough) })}
      body={t(long ? 'newPlan.noTime.dailyLong' : 'newPlan.noTime.dailyBody')}
      onClick={() => onMinutes(enough)}
    />
  );
  const fewer = <Way key="fewer" icon="menuBook" first={enough === null || long} title={t('newPlan.noTime.fewer')} body={t('newPlan.noTime.fewerBody')} onClick={() => onChoose(1)} />;
  const dates = <Way key="dates" icon="edit" title={t(from > today ? 'newPlan.noTime.datesSooner' : 'newPlan.noTime.dates')} body={t('newPlan.noTime.datesBody')} onClick={() => onChoose(2)} />;
  return (
    <div className="content-enter flex flex-col gap-4 sm:gap-6">
      <section className={cn(CARD_CLASS, 'p-4 sm:p-6')}>
        <h2 className="font-headline text-headline-md text-on-surface">{t('newPlan.noTime.title')}</h2>
        <p className="mt-1 text-body-lg text-on-surface-variant">{t('newPlan.noTime.body')}</p>
        <ul className="mt-4 divide-y divide-outline-variant border-t border-outline-variant">
          {shortExams(checks, (check) => check.missing_minutes).map((check) => (
              <li key={check.exam_date} className="flex flex-col gap-x-6 gap-y-1 py-3 sm:flex-row sm:items-baseline sm:justify-between">
                <span className="min-w-0 text-body-lg text-on-surface [overflow-wrap:anywhere]">
                  {names(check.exam_date) ? t('studyPlans.exams.until', { course: names(check.exam_date) }) : t('newPlan.noTime.exam')}
                  <span className="block text-body-md text-on-surface-variant">{formatDay(check.exam_date, i18n.language, 'weekday')}</span>
                </span>
                <span className="text-body-lg font-medium text-error">{t('newPlan.noTime.missing', { time: text.duration(check.missing_minutes) })}</span>
              </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="ways" className="flex flex-col gap-3">
        <h3 id="ways" className="font-headline text-headline-sm text-on-surface">
          {t('newPlan.noTime.ways')}
        </h3>
        {!draft ? <Way icon="edit" first title={t('newPlan.noTime.again')} body={t('newPlan.noTime.againBody')} onClick={() => onChoose(1)} /> : long ? [fewer, dates, moreTime] : [moreTime, fewer, dates]}
        {draft && <p className="text-body-md text-on-surface-variant">{t('newPlan.noTime.kept')}</p>}
      </section>
    </div>
  );
}

function Way({ icon, first, title, body, onClick }: { icon: IconName; first?: boolean; title: string; body: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-18 w-full items-center gap-4 rounded-md border bg-surface p-4 text-start transition-colors duration-(--motion-state) hover:border-primary hover:bg-surface-container-low sm:px-6',
        first ? 'border-primary' : 'border-outline-variant',
      )}
    >
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', first ? 'bg-primary text-on-primary' : 'bg-primary-container text-on-primary-container')}>
        <Icon name={icon} size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-body-lg font-medium text-on-surface">{title}</span>
        <span className="block text-body-md text-on-surface-variant">{body}</span>
      </span>
      <Icon name="chevronRight" size={20} className="shrink-0 text-on-surface-variant" />
    </button>
  );
}
