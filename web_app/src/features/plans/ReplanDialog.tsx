import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { playPageEnter } from '../../shared/lib/usePageEnter';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { Icon } from '../../shared/ui/Icon';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import type { Plan, ReplanCheck } from './api';
import { DailyTime } from './DailyTime';
import { Fold } from '../../shared/ui/Fold';
import { isLater, saveLater } from './deviceStorage';
import { formatDay } from './planDates';
import { examsOf, progressOf } from './planProgress';
import { isDailyTime, LONG_DAY_MINUTES, MAX_MINUTES, shortExams } from './planTime';
import { usePlanText } from './planText';
import { forgetGonePlan, reloadPlan } from './taskMarks';
import { useSayLost } from './useMarkTask';
import { checksWith, enoughDaily, replan, replanDate, replanOf, type ReplanOutcome } from './replan';

const DEFAULT_MINUTES = 120;
/** The parts of a split task are one task, as everywhere. */
const count = (tasks: Parameters<typeof progressOf>[0]) => progressOf(tasks).total_tasks;

/**
 * Rearranging a plan, for the page of a plan and the current plan in the list. `area`: what changes with it, with
 * today's tasks in it (data-today). `ownPage`: on the page of the plan.
 */
export function useReplan(plan: Plan | undefined, today: string, area: RefObject<HTMLElement | null>, ownPage = false) {
  const { t } = useTranslation();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const ask = useCallback(() => setAsking(true), []);
  const sayLost = useSayLost(ownPage);
  const found = plan && replanOf(plan, today);

  // The new days come in gently, with today's in sight. Not when the plan was rearranged on another device.
  const mine = useRef(false);
  const times = plan?.replan_history?.length ?? 0;
  const finish = (end?: 'done' | 'gone') => {
    setAsking(false);
    if (end === 'gone') sayLost(end);
    if (end !== 'done') return;
    mine.current = true;
    toast.show({ tone: 'success', message: t('studyPlans.replan.done') });
  };
  useLayoutEffect(() => {
    if (!mine.current || asking) return;
    mine.current = false;
    playPageEnter(area.current, 0);
    focusToday(area.current);
  }, [asking, times, area]);

  return {
    found,
    /** Undefined when there is nothing to rearrange. */
    ask: found?.moves.length ? ask : undefined,
    dialog: asking && plan && found && <ReplanDialog plan={plan} today={today} onClose={finish} />,
  };
}

/** To today's heading, and there on the screen when it was not. */
function focusToday(area: HTMLElement | null) {
  const heading = area?.querySelector<HTMLElement>('[data-today]');
  if (!heading) return;
  const { top, bottom } = heading.getBoundingClientRect();
  if (top < 80 || bottom > window.innerHeight * 0.6) heading.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  heading.focus({ preventScroll: true });
}

/**
 * A calm line above today's tasks, when some are left from the days before. "Not now" is for today, and folds it.
 * With `key` = how often the plan was rearranged, it is gone at once then: what is below must not move any more, because
 * the page goes to today's tasks.
 */
export function LateTasks({ plan, today, late, area, onReplan, className }: { plan: Plan; today: string; late: Plan['schedule'][number]['tasks']; area: RefObject<HTMLElement | null>; onReplan: () => void; className?: string }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const [, setPressed] = useState(0);
  const open = late.length > 0 && !isLater(user.user_id, plan.plan_id, today);
  // While it folds it says what it said.
  const [shown, setShown] = useState(count(late));
  if (open && shown !== count(late)) setShown(count(late));
  return (
    <Fold open={open}>
      <section aria-label={t('studyPlans.replan.action')} className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-1', className)}>
        <p className="min-w-0 flex-1 basis-56 text-body-lg text-on-surface">{t('studyPlans.replan.late', { count: shown })}</p>
        <div className="-mx-1 flex gap-1">
          <Button variant="tonal" size="sm" className="min-h-11" onClick={onReplan}>
            {t('studyPlans.replan.offer')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            onClick={() => {
              saveLater(user.user_id, plan.plan_id, today);
              setPressed((n) => n + 1);
              area.current?.querySelector<HTMLElement>('[data-today]')?.focus({ preventScroll: true });
            }}
          >
            {t('studyPlans.replan.notNow')}
          </Button>
        </div>
      </section>
    </Fold>
  );
}

function ReplanDialog({ plan, today, onClose }: { plan: Plan; today: string; onClose: (end?: 'done' | 'gone') => void }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [minutes, setMinutes] = useState(plan.generation_parameters.daily_study_minutes || DEFAULT_MINUTES);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Exclude<ReplanOutcome, 'done' | 'gone'> | null>(null);
  const [wrongTime, setWrongTime] = useState(false);
  /** The service found too little time before these exams. */
  const [short, setShort] = useState<ReplanCheck[] | null>(null);
  const { moves, tooLate } = replanOf(plan, today);
  const date = replanDate(plan, today);
  const enough = useMemo(() => short && enoughDaily(plan, date, short), [plan, date, short]);
  /** No daily time is enough: another plan is the way on. */
  const never = !!short && enough === null;
  const main = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  useEffect(() => {
    if (never) main.current?.focus(); // the button that was pressed is gone
  }, [never]);
  const answer = useRef<HTMLDivElement>(null);
  // Nothing is returned: newer browsers give a promise here, which React would take for a clean-up.
  const showAnswer = () => void answer.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  useEffect(() => showAnswer(), [outcome, short]);

  const reload = () => void reloadPlan(client, plan.plan_id);
  const send = async () => {
    if (!isDailyTime(minutes)) return setWrongTime(true);
    setBusy(true); // the answer of before stays until the next one, so the dialog keeps its height
    const next = await replan(client, plan.plan_id, today, minutes, outcome === 'unsure').catch((error: unknown): ReplanOutcome => {
      console.error(error); // nobody expected it: the dialog can be used again all the same
      return 'failed';
    });
    setBusy(false);
    if (next === 'gone') void forgetGonePlan(client, plan.plan_id);
    if (next === 'done' || next === 'gone') return onClose(next);
    setOutcome(next);
    const tooShort = typeof next === 'object' ? next.short : null;
    setShort(tooShort);
    // The service may count with a newer plan (changed on another device): so do the numbers here then.
    if (tooShort) reload();
  };
  const take = (time: number) => {
    setMinutes(time);
    main.current?.focus({ preventScroll: true }); // the suggestion goes away
  };
  const close = () => {
    if (outcome === 'unsure') reload();
    onClose();
  };

  if (!moves.length) {
    return (
      <Dialog title={t('studyPlans.replan.action')} onClose={close}>
        <p className="text-body-lg text-on-surface">{t('studyPlans.replan.nothing')}</p>
        <DialogActions>
          <Button className="min-h-11" onClick={close}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog title={t('studyPlans.replan.action')} onClose={close} busy={busy} wide>
      <p className="text-body-lg text-on-surface">{t('studyPlans.replan.left', { count: count(moves) })}</p>
      {/* While it is sent, the time is what was sent. */}
      <div inert={busy}>
        <DailyTime minutes={minutes} error={wrongTime && !isDailyTime(minutes)} onChange={setMinutes} />
      </div>
      <ul className="flex flex-col gap-2 text-body-md text-on-surface-variant">
        <Fact icon="calendarToday">{date === today ? t('studyPlans.replan.moves') : t('studyPlans.replan.movesFrom', { date: formatDay(date, i18n.language, 'short') })}</Fact>
        <Fact icon="check">{t('studyPlans.replan.stays')}</Fact>
        {tooLate.length > 0 && <Fact icon="info">{t('studyPlans.replan.tooLate', { count: count(tooLate) })}</Fact>}
      </ul>
      {outcome && (
        // The dialog grows with it.
        <div
          ref={answer}
          onTransitionEnd={(event) => event.target === event.currentTarget && showAnswer()}
          className="h-auto shrink-0 overflow-hidden transition-[height] duration-(--motion-enter) ease-state [interpolate-size:allow-keywords] starting:h-0"
        >
          {short && <Short missingWith={(time) => shortExams(checksWith(plan, date, short, time), (check) => check.shortage_minutes)} minutes={minutes} enough={enough} plan={plan} onTake={take} />}
          {typeof outcome === 'string' && <Banner tone={outcome === 'changed' ? 'info' : 'error'}>{t(`studyPlans.replan.${outcome}`)}</Banner>}
        </div>
      )}
      <DialogActions>
        <Button variant="secondary" className="min-h-11" onClick={close} disabled={busy}>
          {t('common.cancel')}
        </Button>
        {never ? (
          <Link ref={main} to="/study-plans/new" className={buttonClass({ className: 'min-h-11' })}>
            <Icon name="add" size={18} />
            {t('studyPlans.new')}
          </Link>
        ) : (
          <Button ref={main} className="min-h-11" onClick={() => void send()} loading={busy}>
            {t(outcome === 'unsure' ? 'studyPlans.replan.check' : 'studyPlans.replan.confirm')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function Fact({ icon, children }: { icon: 'calendarToday' | 'check' | 'info'; children: string }) {
  return (
    <li className="flex items-start gap-2">
      <Icon name={icon} size={18} className="mt-0.75 text-primary" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

interface ShortProps {
  /** Until which exams time is missing, with this daily time. */
  missingWith: (minutes: number) => ReplanCheck[];
  /** Chosen now. */
  minutes: number;
  /** The shortest daily time that would do. */
  enough: number | null;
  plan: Plan;
  onTake: (minutes: number) => void;
}

/** How much is missing until which exam and what would do; or, once such a time is chosen, that it is enough. */
function Short({ missingWith, minutes, enough, plan, onTake }: ShortProps) {
  const { t } = useTranslation();
  const text = usePlanText();
  const exams = examsOf(plan);
  const tooShort = missingWith(minutes).length > 0;
  const fits = !tooShort && minutes <= MAX_MINUTES;
  // While one of the two folds away, it says what it said.
  const [last, setLast] = useState({ short: minutes, fits: minutes });
  if (tooShort && last.short !== minutes) setLast({ ...last, short: minutes });
  if (fits && last.fits !== minutes) setLast({ ...last, fits: minutes });
  return (
    <>
      <Fold open={tooShort}>
        <section role="alert" className="flex flex-col gap-3 rounded-md border border-warning bg-warning-container p-4 text-body-md text-on-warning-container">
          <p className="font-medium">{t('studyPlans.replan.short', { time: text.duration(last.short) })}</p>
          <ul className="flex flex-col gap-1">
            {missingWith(last.short).map((check) => (
              <li key={check.exam_date} className="flex flex-wrap justify-between gap-x-4">
                <span className="min-w-0 [overflow-wrap:anywhere]">{t('studyPlans.exams.until', { course: text.courses(exams.filter((exam) => exam.date === check.exam_date)) })}</span>
                <span className="font-medium">{t('studyPlans.replan.missing', { time: text.duration(check.shortage_minutes) })}</span>
              </li>
            ))}
          </ul>
          {enough === null ? (
            <p>{t('studyPlans.replan.never')}</p>
          ) : (
            <>
              <p>{t(enough > LONG_DAY_MINUTES ? 'studyPlans.replan.enoughLong' : 'studyPlans.replan.enough', { time: text.duration(enough) })}</p>
              <Button variant="secondary" size="sm" className="min-h-11 self-start" onClick={() => onTake(enough)}>
                {t('studyPlans.replan.take', { time: text.duration(enough) })}
              </Button>
            </>
          )}
        </section>
      </Fold>
      <Fold open={fits}>
        <Banner tone="success">{t(last.fits > LONG_DAY_MINUTES ? 'studyPlans.replan.fitsLong' : 'studyPlans.replan.fits', { time: text.duration(last.fits) })}</Banner>
      </Fold>
    </>
  );
}
