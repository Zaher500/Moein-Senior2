import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { playPageEnter } from '../../shared/lib/usePageEnter';
import { usePlace } from '../../shared/lib/usePlace';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { Icon } from '../../shared/ui/Icon';
import { useCurrentUser } from '../auth/guards';
import { readDraft, writeDraft } from './deviceStorage';
import { firstOpenStep, firstProblem, lecturesIn, MAX_LECTURES, NEW_DRAFT, timeProblems, withKnownLectures, withoutLecture, withoutPastDates, type PlanDraft, type Step } from './draft';
import { holdsBack, useMaking, waitingPath } from './making';
import { PAGE_CLASS } from './PlanFrame';
import { useToday } from './planDates';
import { chosenLecturesQuery, coursesQuery } from './newPlanApi';
import { StepLectures } from './StepLectures';
import { StepReview } from './StepReview';
import { StepTime } from './StepTime';
import { useMakePlan } from './useMakePlan';

const STEPS = ['lectures', 'time', 'review'] as const;
/** Longer than between the two taps of a double tap. */
const REST_MS = 500;
const NOTHING_REMOVED = { deleted: [] as string[], unready: [] as string[] };
const NO_NOTES = { kept: false, dates: false, ...NOTHING_REMOVED };

/** What an entry of the history knows about its step. */
export interface StepState {
  /** How many steps were taken since the page was opened: so many entries of the history are its own. */
  taken?: number;
  /** Came from "Edit" on the review. */
  editing?: true;
  /** Came from the waiting page, to change something. */
  fixing?: true;
  /** The text of this lecture is not ready. */
  notReady?: string;
}

/**
 * /study-plans/new?step=1..3: the lectures, the time, the review. Each step is an entry of the history, so Back goes
 * to the one before. The choices are kept in this browser after every change (deviceStorage.ts).
 */
export function NewPlanPage() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const today = useToday();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const { taken = 0, editing, fixing, notReady } = (location.state ?? {}) as StepState;
  const { sending, problem, make, forgetProblem } = useMakePlan();
  const place = usePlace(true);

  // ---- The choices ------------------------------------------------------------------------------
  const [saved] = useState(() => readDraft(user.user_id));
  const [draft, setDraft] = useState<PlanDraft>(() => (saved ? withoutPastDates(saved, today) : NEW_DRAFT));
  useEffect(() => writeDraft(user.user_id, draft === NEW_DRAFT ? null : draft), [user.user_id, draft]);
  /** What is said about the choices of the last time, until the next step. That they are from then: only until the first change. */
  const [notes, setNotes] = useState(() => ({ kept: !!saved?.courses.length && !taken && !fixing && !notReady && !place.returned, dates: !!saved && draft !== saved, ...NOTHING_REMOVED }));
  const change = (next: PlanDraft) => {
    forgetProblem();
    if (notes.kept) setNotes({ ...notes, kept: false });
    setDraft(next);
  };
  // A lecture may have been deleted or renamed since, or was chosen when that did not need a ready one.
  const [earlier] = useState(() => saved?.courses ?? []);
  const known = useQuery({ ...chosenLecturesQuery(earlier), enabled: earlier.length > 0 });
  const [checked, setChecked] = useState(false);
  if (known.data && !checked) {
    setChecked(true);
    const { draft: left, deleted, notReady: unready } = withKnownLectures(draft, earlier.flatMap((course) => course.lectures.map((lecture) => lecture.id)), known.data);
    setDraft(left);
    if (deleted.length || unready.length) setNotes({ ...notes, deleted, unready });
  }

  // ---- The step ---------------------------------------------------------------------------------
  const making = useMaking(user.user_id);
  /** One plan at a time: the waiting page takes the place of this one. */
  const away = !sending && holdsBack(making) ? waitingPath(making) : null;
  const [closed] = useState(!!away);
  const asked = Math.min(3, Math.max(1, Math.trunc(Number(params.get('step'))) || 1)) as Step;
  const open = firstOpenStep(draft, today);
  const wanted = Math.min(asked, open) as Step;
  const [step, setStep] = useState(wanted);
  if (!away && !sending && step !== wanted) {
    setStep(wanted);
    if (notes.kept) setNotes({ ...notes, kept: false }); // also with the Back of the browser
  }
  const courses = useQuery({ ...coursesQuery, enabled: step === 1 });
  /** "Next" was pressed on this step though something is missing. */
  const [tried, setTried] = useState<Step | null>(null);
  const complain = (tried === step || asked > step) && open === step;

  const go = (to: Step, state?: StepState) => {
    setNotes(NO_NOTES);
    setTried(null);
    void navigate(`/study-plans/new?step=${to}`, { state: { ...state, taken: taken + 1 } satisfies StepState });
  };
  const back = () => void (taken ? navigate(-1) : navigate(`/study-plans/new?step=${step - 1}`, { replace: true }));

  // Its own entries of the history go first, so that Back from the waiting page leads to where the student came from.
  const left = useRef<number | null>(null);
  useEffect(() => {
    if (!away || left.current === taken) return;
    left.current = taken;
    void (taken ? navigate(-taken) : navigate(away, { replace: true }));
  }, [away, taken, navigate]);

  // ---- Motion and focus -------------------------------------------------------------------------
  const body = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    playPageEnter(body.current, step - shown.current);
    shown.current = step;
    window.scrollTo({ top: 0, behavior: 'instant' });
    body.current?.querySelector('h2')?.focus({ preventScroll: true });
  }, [step]);
  // Every step opens at its top, also with Back: the browser must not put it where it was left. It asks each entry of
  // the history, so the next page gets its own setting again. (Back from another page: usePlace.)
  useLayoutEffect(() => {
    window.history.scrollRestoration = 'manual';
    return () => void (window.history.scrollRestoration = 'auto');
  }, [location.key]);
  const showMissing = () => {
    setTried(step);
    requestAnimationFrame(() => {
      const field = body.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: 'center' });
    });
  };

  // ---- Creating ---------------------------------------------------------------------------------
  const [refusedId, setRefusedId] = useState(notReady);
  const create = async (from: PlanDraft) => {
    setRefusedId(undefined);
    const outcome = await make(from, today);
    if (outcome && 'notReady' in outcome) setRefusedId(outcome.notReady);
    if (outcome && 'planId' in outcome) void navigate(`/study-plans/${outcome.planId}`, { replace: true });
    // Being made: `away` above.
  };
  /** Nothing was made: a lecture is not ready. The main button then leaves it out and asks again, in one press. */
  const refused = step === 3 && !sending && !away ? withoutRefused(draft, refusedId) : null;
  const mainLabel = refused ? (refused.nothingLeft ? 'newPlan.notReady.others' : 'newPlan.notReady.without') : step === 3 ? 'newPlan.create' : editing && open === 3 ? 'newPlan.toReview' : 'newPlan.next';
  const next = () => {
    if (notes.kept) setNotes({ ...notes, kept: false });
    if (open === step && step < 3) return showMissing();
    if (refused?.nothingLeft) return go(1, { editing: true });
    if (refused) {
      change(refused.rest);
      return void create(refused.rest);
    }
    if (step === 3) return void create(draft);
    // From "Edit" back to the review, unless something is missing now.
    if (editing && open === 3) return void navigate(-1);
    go((step + 1) as Step);
  };
  const [startingOver, setStartingOver] = useState(false);
  const startAgain = () => {
    setStartingOver(false);
    change(NEW_DRAFT);
    setTried(null);
    setNotes(NO_NOTES);
    if (asked > 1) void navigate('/study-plans/new?step=1', { replace: true, state: { taken } satisfies StepState });
  };

  // No courses yet: there is nothing to go on with, only the way to add one.
  const nothing = step === 1 && courses.data?.length === 0;
  // Two quick taps are meant for one button. The next step has its own in the same place ("Create the plan"!), and so
  // has the answer that a lecture is not ready: for a moment the buttons there take no tap.
  const bar = useRef<HTMLDivElement>(null);
  const isRefused = !!refused;
  const rested = useRef(false);
  useLayoutEffect(() => {
    if (!rested.current) return void (rested.current = true); // the page has just opened
    bar.current?.querySelectorAll('button').forEach((button) => button.animate?.({ pointerEvents: ['none', 'none'] }, REST_MS));
  }, [step, isRefused]);
  if (closed && away) return null;
  const count = lecturesIn(draft);
  const problems = timeProblems(draft, today);
  let missing: string | undefined;
  if (complain && step === 1) missing = t('newPlan.missing.lectures');
  else if (complain && problems) {
    const { text, name } = firstProblem(problems, draft);
    missing = t(`newPlan.missing.${text}`, { name: `\u2068${name}\u2069` });
  }
  return (
    <div className={cn(PAGE_CLASS, 'plan-steps')}>
      <div className="-mx-3 -my-1 flex min-h-11 items-center justify-between gap-4">
        <Link to="/study-plans" className={buttonClass({ variant: 'ghost', size: 'sm', className: 'min-h-11' })}>
          <Icon name="arrowBack" size={18} />
          {t('studyPlans.back')}
        </Link>
        {count > 0 && (
          <Button variant="ghost" size="sm" className="min-h-11" disabled={sending || !!away} onClick={() => setStartingOver(true)}>
            {t('newPlan.kept.startAgain')}
          </Button>
        )}
      </div>
      <ol aria-label={t('newPlan.title')} className="grid grid-cols-3 gap-2">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={step === i + 1 ? 'step' : undefined} className="flex flex-col gap-1.5">
            <span className={cn('h-1.5 rounded-full transition-colors duration-(--motion-enter)', step > i ? 'bg-primary' : 'bg-surface-container-high')} />
            <span className={cn('text-label-md', step === i + 1 ? 'text-primary' : 'text-on-surface-variant')}>{t(`newPlan.steps.${name}`)}</span>
          </li>
        ))}
      </ol>
      <div ref={body} className="flex flex-1 flex-col gap-4 sm:gap-6">
        {(notes.dates || notes.deleted.length > 0 || notes.unready.length > 0) && (
          <Banner tone="info">
            {(['deleted', 'unready'] as const).map((why) => notes[why].length > 0 && <p key={why}>{t(`newPlan.kept.${why}`, { count: notes[why].length, names: notes[why].map((name) => `\u2068${name}\u2069`).join(t('studyPlans.comma')) })}</p>)}
            {notes.dates && <p>{t('newPlan.kept.dates')}</p>}
          </Banner>
        )}
        {step === 1 && <StepLectures draft={draft} onChange={change} isOpen={place.isOpen} onToggle={place.toggle} />}
        {step === 2 && <StepTime draft={draft} today={today} complain={complain} onChange={change} />}
        {step === 3 && <StepReview draft={draft} today={today} busy={sending} onEdit={(to) => go(to, { editing: true })} />}
      </div>
      {/* Always in sight, and in the same place on every step. */}
      <div ref={bar} data-step-bar="" hidden={nothing} className="sticky bottom-0 z-10 -mx-4 border-t border-outline-variant bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-[70rem] flex-col gap-3">
          {refused && (
            <Banner tone="warning">
              <p>{t('newPlan.notReady.text')}</p>
              <p dir={dirOf(refused.name)} className="font-medium [overflow-wrap:anywhere] text-align-match-parent">
                {refused.name}
              </p>
            </Banner>
          )}
          {step === 3 && !sending && !away && !refused && problem && <Banner tone="error">{t(`newPlan.problems.${problem}`)}</Banner>}
          {/* Here and not above the choices: when it goes, nothing moves under the finger. */}
          {notes.kept && (
            <p role="status" className="flex items-start gap-2 text-body-md text-on-surface">
              <Icon name="info" size={20} className="mt-0.5 shrink-0 text-primary" />
              {t('newPlan.kept.title')}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3">
            {/* What is missing may be long: on phones it has a line of its own. */}
            <p role={complain ? 'alert' : 'status'} className={cn('min-w-0 flex-1 text-body-md', complain ? 'text-error [overflow-wrap:anywhere] max-sm:basis-full' : 'text-on-surface-variant')}>
              {missing ?? (step === 1 ? t('newPlan.lectures.count', { chosen: count, max: MAX_LECTURES }) : '')}
            </p>
            {step > 1 && (
              <Button variant="secondary" className="min-h-12" disabled={sending || !!away} onClick={back}>
                {t('newPlan.back')}
              </Button>
            )}
            <Button className="min-h-12 min-w-28" loading={sending || !!away} onClick={next}>
              {t(mainLabel)}
            </Button>
          </div>
        </div>
      </div>
      {startingOver && (
        <ConfirmDialog title={t('newPlan.kept.sure')} confirmLabel={t('newPlan.kept.startAgain')} onConfirm={startAgain} onClose={() => setStartingOver(false)}>
          <p>{t('newPlan.kept.sureBody')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The lecture whose text is not ready, and the choices without it. Null when it is not among them (any more). */
function withoutRefused(draft: PlanDraft, lectureId: string | undefined) {
  const course = draft.courses.find((other) => other.lectures.some((lecture) => lecture.id === lectureId));
  if (!course) return null;
  const rest = withoutLecture(draft, lectureId!);
  return { name: course.lectures.find((lecture) => lecture.id === lectureId)!.name, rest, nothingLeft: !rest.courses.length };
}
