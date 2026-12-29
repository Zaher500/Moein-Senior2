import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useNow } from '../../shared/lib/useNow';
import { isUuid } from '../../shared/lib/uuid';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { useCurrentUser } from '../auth/guards';
import type { StepState } from './NewPlanPage';
import { NotEnoughTime } from './NotEnoughTime';
import { readDraft, writeDraft, type MakingPlan } from './deviceStorage';
import { firstOpenStep, type PlanDraft, type Step } from './draft';
import { againAfter, LAST, lateAfter, useMaking, waitingPath } from './making';
import { CARD_CLASS, Notice, PAGE_CLASS, Retry } from './PlanFrame';
import { useToday } from './planDates';
import { failedOnce, useLectureNames, usePlan } from './queries';
import { usePlanJob, useSettle } from './usePlanJob';
import { useMakePlan } from './useMakePlan';

/** The last step is seen for a moment before the plan opens. */
const READY_MS = 900;
const STEPS = ['sent', 'making', 'done'] as const;

/** /study-plans/jobs/:jobId: a plan that is being made. "last" in place of the id: the answer to the request was lost. */
export function JobPage() {
  const { jobId = '' } = useParams();
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const making = useMaking(user.user_id);
  const lost = jobId === LAST;
  const mine = making && (lost ? !making.jobId : making.jobId === jobId) ? making : null;
  // A lost request goes on as it was here, also when the browser has forgotten it because its plan is ready.
  const [first, setFirst] = useState(mine);
  if (lost && mine && mine.at !== first?.at) setFirst(mine);
  if (lost && !mine && !first) return <Navigate to={making ? waitingPath(making) : '/study-plans'} replace />;
  return (
    <div className={PAGE_CLASS}>
      <Link to="/study-plans" className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3 -my-1 min-h-11 self-start' })}>
        <Icon name="arrowBack" size={18} />
        {t('studyPlans.back')}
      </Link>
      {lost || isUuid(jobId) ? (
        <Job key={lost ? first?.at : jobId} jobId={lost ? undefined : jobId} making={mine ?? first} />
      ) : (
        <Notice icon="searchOff" title={t('newPlan.job.missing')} body={t('newPlan.job.missingBody')} />
      )}
    </div>
  );
}

function Job({ jobId, making }: { jobId: string | undefined; making: MakingPlan | null }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const today = useToday();
  const navigate = useNavigate();
  const settle = useSettle(user.user_id);
  const job = usePlanJob(jobId, making);
  const state = job.data;
  const { sending, problem, make } = useMakePlan();

  // ---- Ready: the plan and the names of its lectures are loaded here, so its page opens complete -------------
  const planId = state?.kind === 'ready' ? state.planId : '';
  const plan = usePlan(planId, !!planId);
  const names = useLectureNames(plan.data);
  const complete = !!plan.data && names.settled;
  const deleted = isApiError(plan.error) && plan.error.status === 404;
  const waited = useRef(false);
  useEffect(() => {
    if (state?.kind === 'waiting') waited.current = true;
    if (state) settle(jobId, state);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each answer
  }, [state, jobId]);
  useEffect(() => {
    if (!complete) return;
    const timer = setTimeout(() => void navigate(`/study-plans/${planId}`, { replace: true }), waited.current ? READY_MS : 0);
    return () => clearTimeout(timer);
  }, [complete, planId, navigate]);

  // ---- Again, or after a change ---------------------------------------------------------------------------------
  // Only for the last plan that was asked for here: the choices belong to that one.
  const [draft] = useState<PlanDraft | null>(() => (making ? readDraft(user.user_id) : null));
  const choose = (step: Step, more?: StepState) => void navigate(`/study-plans/new?step=${step}`, { state: { fixing: true, ...more } satisfies StepState });
  const again = async () => {
    // No choices any more, or a date is over: they are to be made first.
    if (!draft || firstOpenStep(draft, today) < 3) return choose(3);
    const outcome = await make(draft, today);
    if (!outcome || 'problem' in outcome) return;
    if ('notReady' in outcome) return choose(3, { notReady: outcome.notReady });
    void navigate('planId' in outcome ? `/study-plans/${outcome.planId}` : waitingPath(outcome.making), { replace: true });
  };
  const takeMinutes = (minutes: number) => {
    writeDraft(user.user_id, draft && { ...draft, minutes });
    choose(2);
  };
  const refusal = problem && !sending && (
    <Banner tone="error" className="w-full max-w-lg text-start">
      {t(`newPlan.problems.${problem}`)}
    </Banner>
  );

  if (!state) {
    if (isApiError(job.error) && job.error.status === 404) return <Notice icon="searchOff" title={t('newPlan.job.missing')} body={t('newPlan.job.missingBody')} />;
    if (failedOnce(job)) return <Retry text={t('newPlan.job.error')} busy={job.isFetching} onRetry={() => void job.refetch()} />;
  }
  if (deleted) {
    return (
      <Notice icon="calendarToday" title={t('newPlan.job.deleted')} body={t('newPlan.job.deletedBody')}>
        <Link to="/study-plans/new" className={buttonClass({ className: 'min-h-11' })}>
          <Icon name="add" size={18} />
          {t('studyPlans.new')}
        </Link>
      </Notice>
    );
  }
  if (state?.kind === 'noTime') return <NotEnoughTime checks={state.checks} start={making?.start} draft={draft} today={today} onChoose={choose} onMinutes={takeMinutes} />;
  if (state?.kind === 'failed') {
    return (
      <Notice icon="error" title={t('newPlan.failed.title')} body={t(draft ? 'newPlan.failed.body' : 'newPlan.failed.bodyGone')}>
        <div className="mt-2 flex w-full flex-wrap justify-center gap-3 max-sm:flex-col">
          <Button icon="refresh" className="min-h-11" loading={sending} onClick={() => void again()}>
            {t('common.retry')}
          </Button>
          <Button variant="secondary" icon="edit" className="min-h-11" disabled={sending} onClick={() => choose(3)}>
            {t('newPlan.failed.change')}
          </Button>
        </div>
        {refusal}
      </Notice>
    );
  }
  return (
    <Waiting
      // Nothing is known yet: as it most likely is.
      sure={state?.kind === 'waiting' ? state.sure : !!jobId}
      started={state?.kind === 'waiting' && state.started}
      ready={state?.kind === 'ready'}
      // The plan is there, but could not be loaded.
      open={state?.kind === 'ready' && !plan.data && failedOnce(plan) ? planId : null}
      making={making}
      sending={sending}
      onAgain={() => void again()}
    >
      {refusal}
    </Waiting>
  );
}

interface WaitingProps {
  sure: boolean;
  started: boolean;
  ready: boolean;
  open: string | null;
  making: MakingPlan | null;
  sending: boolean;
  onAgain: () => void;
  children: ReactNode;
}

/** Only what the server says. Nothing here needs the student to stay. */
function Waiting({ sure, started, ready, open, making, sending, onAgain, children }: WaitingProps) {
  const { t } = useTranslation();
  const now = useNow(1000);
  const [opened] = useState(() => Date.now());
  const age = now - (making?.at ?? opened);
  const lectures = making?.lectures ?? 20;
  const again = !ready && age >= againAfter({ jobId: sure ? 'known' : undefined, lectures });
  const text = ready ? 'ready' : !sure ? (again ? 'lostLong' : 'lost') : again ? 'stuck' : age >= lateAfter(lectures) ? 'late' : started ? 'started' : 'received';
  /** The step it is at: received, being made, ready. */
  const at = ready ? 2 : started ? 1 : 0;
  return (
    <section aria-labelledby="making-plan" className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-6 px-4 py-10 sm:py-14 short:py-8')}>
      <h2 id="making-plan" className="text-center text-balance font-headline text-headline-md text-on-surface">
        {t(ready ? 'newPlan.waiting.titleReady' : sure ? 'newPlan.waiting.title' : 'newPlan.waiting.titleLost')}
      </h2>
      {sure && (
        <ol className="flex flex-col">
          {STEPS.map((name, i) => {
            const done = i < at || ready;
            return (
              <li key={name} aria-current={i === at ? 'step' : undefined} className="relative flex min-h-14 items-start gap-3 last:min-h-7">
                {i < 2 && <span aria-hidden="true" className={cn('absolute start-[0.6875rem] top-7 bottom-1 w-0.5 rounded-full', done ? 'bg-primary' : 'bg-outline-variant')} />}
                <span aria-hidden="true" className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2', done ? 'border-primary bg-primary text-on-primary' : i === at ? 'border-primary' : 'border-outline-variant')}>
                  {done ? <Icon name="check" size={16} className="check-grow" /> : i === at && <span className={cn('size-2.5 rounded-full bg-primary', !again && 'step-pulse')} />}
                </span>
                <span className={cn('text-body-lg', i === at ? 'font-medium text-on-surface' : done ? 'text-on-surface' : 'text-on-surface-variant')}>
                  {t(`newPlan.waiting.steps.${name}`)}
                  {done && <span className="sr-only"> {t('newPlan.waiting.stepDone')}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {/* Room for three lines, so a new text moves nothing. */}
      <div role="status" className="flex min-h-21 max-w-md items-start justify-center text-center">
        <p key={text} className="answer-arrive text-body-lg text-on-surface">
          {t(`newPlan.waiting.${text}`)}
        </p>
      </div>
      {open ? (
        <Link to={`/study-plans/${open}`} replace className={buttonClass({ className: 'min-h-11' })}>
          {t('studyPlans.open')}
        </Link>
      ) : again ? (
        <Button icon="refresh" className="min-h-11" loading={sending} onClick={onAgain}>
          {t('newPlan.waiting.again')}
        </Button>
      ) : (
        // Its room stays when it goes.
        <p className={cn('flex max-w-md items-start gap-2 text-start text-body-md text-on-surface-variant', ready && 'invisible')}>
          <Icon name="info" size={20} className="mt-0.5 shrink-0 text-primary" />
          {t(making ? 'newPlan.waiting.leave' : 'newPlan.waiting.leaveLater')}
        </p>
      )}
      {children}
    </section>
  );
}
