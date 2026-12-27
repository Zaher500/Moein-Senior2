import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { useNow } from '../../shared/lib/useNow';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { LogoMark } from '../../shared/ui/LogoMark';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import { MAX_LECTURES, type Quiz, type QuizChoices } from './api';
import { createQuiz, fileOf, fileProgress, type CreateProblem } from './create';
import type { QuizFormStart } from './CreateQuizForm';
import { readChoices, readWaiting } from './deviceStorage';
import { showPreparing } from './preparing';
import { failureOf, isFinal } from './problems';
import { CARD_CLASS, formPathOf, OriginLink, QUIZ_PAGE_CLASS, useOrigin } from './QuizFrame';
import { SendingFile } from './SendingFile';
import { useProblemText } from './useProblemText';

const MINUTE = 60_000;
/** For each lecture: the server writes them one after the other, in up to 3 rounds of up to 3 minutes. */
const LONG_AFTER_MS = 3 * MINUTE;
const LATE_AFTER_MS = 10 * MINUTE;

/** What the lecture, course or quizzes page is told when the choices are to be changed there. */
export interface QuizFormState {
  createQuiz: QuizFormStart;
}

/**
 * Making a quiz again in the place of one that failed or waits very long for its turn: with the same choices when this
 * browser still knows them, else in the form. `replacing`: the old quiz is being removed, or is gone
 * already, so its page must not ask for it any more.
 */
export function useReplaceQuiz(quizId: string) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const problemText = useProblemText();
  const { state: passedOn } = useLocation();
  const [state, setState] = useState<'idle' | 'creating' | CreateProblem>('idle');
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const again = async (choices: QuizChoices) => {
    setState('creating');
    const outcome = await createQuiz(user.user_id, choices, { replaces: quizId, file: fileOf(quizId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
    if ('problem' in outcome) {
      if (!here.current && outcome.problem !== 'cancelled') toast.show({ tone: 'error', message: problemText(outcome.problem, choices.kind) });
      return setState(outcome.problem);
    }
    showPreparing(queryClient, user.user_id, outcome);
    if (outcome.kept) return setState('idle');
    // If the student left, nothing takes them away from where they are (QuizWatch tells when it is ready).
    if (here.current) void navigate(`/quizzes/${outcome.quizId}`, { replace: true, state: passedOn });
  };
  return { state, again, replacing: state !== 'idle' && state !== 'notReplaced' };
}
type Replace = ReturnType<typeof useReplaceQuiz>;
const KINDS = { EXISTING: 'lecture', SCOPE: 'topic', EXAM: 'exam', FILE: 'file' } as const;

/** The buttons of both pages: with the same choices, or after changing them. */
function useAgain(quiz: Quiz, replace: Replace) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const saved = readChoices(user.user_id, quiz.quiz_id);
  // A file is known only until the page is reloaded, and one that was just refused is not sent again.
  const choices = saved?.kind === 'file' && (!fileOf(quiz.quiz_id) || isFinal(replace.state)) ? undefined : saved;
  const change = () => {
    const initial: Partial<QuizChoices> = choices ?? { kind: KINDS[quiz.source], count: quiz.num_questions };
    void navigate(formPathOf(quiz), { state: { createQuiz: { initial, replaces: quiz.quiz_id } } satisfies QuizFormState });
  };
  return { again: () => (choices ? void replace.again(choices) : change()), change, known: !!choices };
}

/** Being prepared: calm, and nothing here needs the student to wait. Only what is known is said; there is no percentage. */
export function PreparingPage({ quiz, replace }: { quiz: Quiz; replace: Replace }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const now = useNow(1000);
  const { again } = useAgain(quiz, replace);
  /** Asked for in this browser: it will say when the quiz is ready. */
  const [waited] = useState(() => readWaiting(user.user_id).find((other) => other.id === quiz.quiz_id));
  const [since] = useState(() => waited?.at ?? (Date.parse(quiz.created_at) || Date.now()));
  // An exam's lectures are known only to the tab that made it. Each has at least one question.
  const [lectures] = useState(() => (quiz.source === 'EXAM' ? (readChoices(user.user_id, quiz.quiz_id)?.lectureIds.length ?? Math.min(MAX_LECTURES, quiz.num_questions)) : 1));
  const age = (now - since) / lectures;
  // While it is being written it is never offered again: that would throw away work that is paid for.
  const writing = quiz.status === 'PROCESSING';
  const stage = age >= LATE_AFTER_MS && !writing ? 'late' : age >= LONG_AFTER_MS ? 'long' : writing ? 'writing' : 'queued';
  const busy = replace.state === 'creating';
  return (
    <div className={QUIZ_PAGE_CLASS}>
      <OriginLink origin={quiz} />
      <section aria-labelledby="quiz-title" className={cn(CARD_CLASS, 'content-enter flex flex-col items-center px-6 py-10 text-center sm:py-14 short:py-8')}>
        <span aria-hidden="true" className="relative mb-6 flex size-16 items-center justify-center">
          <span className={cn('absolute inset-0 rounded-lg bg-primary', stage !== 'late' && 'moein-halo')} />
          <span className="relative flex size-16 items-center justify-center rounded-lg bg-primary text-on-primary">
            <LogoMark className={cn('size-10', stage !== 'late' && 'moein-breathe')} />
          </span>
        </span>
        <h2 id="quiz-title" className="font-headline text-headline-md text-on-surface">
          {t('quiz.preparing.title')}
        </h2>
        <p dir={dirOf(quiz.title)} className="mt-1 max-w-xl text-body-lg text-on-surface [overflow-wrap:anywhere]">
          {quiz.title}
        </p>
        <p className="mt-1 text-body-md text-on-surface-variant">{t('quiz.questions', { count: quiz.num_questions })}</p>
        {/* Room for two lines, so a new text moves nothing. */}
        <div role="status" className="mt-6 flex min-h-14 max-w-md items-start justify-center">
          <p key={stage} className="answer-arrive text-body-lg text-on-surface">
            {t(`quiz.preparing.${stage}`)}
          </p>
        </div>
        {stage === 'late' ? (
          <Button icon="refresh" className="mt-2 min-h-11" loading={busy} onClick={again}>
            {t('quiz.preparing.again')}
          </Button>
        ) : (
          <p className="mt-2 flex max-w-md items-start gap-2 text-start text-body-md text-on-surface-variant">
            <Icon name="info" size={20} className="mt-0.5 shrink-0 text-primary" />
            {t(waited ? 'quiz.preparing.leave' : 'quiz.preparing.leaveLater')}
          </p>
        )}
        <Problem quiz={quiz} state={replace.state} />
      </section>
    </div>
  );
}

const kindOf = ({ source }: Quiz) => (source === 'EXAM' ? 'exam' : source === 'FILE' ? 'file' : 'lecture');

function Problem({ quiz, state }: { quiz: Quiz; state: Replace['state'] }) {
  const problemText = useProblemText();
  if (state === 'idle' || state === 'creating' || state === 'cancelled') return null;
  return (
    <Banner tone="error" className="mt-5 max-w-lg text-start">
      {problemText(state, kindOf(quiz))}
    </Banner>
  );
}

export function FailedPage({ quiz, replace }: { quiz: Quiz; replace: Replace }) {
  const { t } = useTranslation();
  const problemText = useProblemText();
  const { again, change, known } = useAgain(quiz, replace);
  const origin = useOrigin(quiz);
  const problem = failureOf(quiz.error_code);
  // The usual reason with a topic: the model found nothing about it.
  const topic = quiz.source === 'SCOPE' && problem === 'generation';
  const file = quiz.source === 'FILE';
  const busy = replace.state === 'creating';
  const upload = useSyncExternalStore(fileProgress.subscribe, fileProgress.get);
  const retry = !isFinal(problem) && (!file || known) && (
    <Button variant={topic ? 'secondary' : 'primary'} icon="refresh" className="min-h-11" loading={busy} onClick={again}>
      {t('common.retry')}
    </Button>
  );
  return (
    <div className={QUIZ_PAGE_CLASS}>
      <OriginLink origin={quiz} />
      <section aria-labelledby="quiz-title" className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-3 px-6 py-10 text-center sm:py-14 short:py-8')}>
        <span className="mb-2 flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="error" size={28} />
        </span>
        <h2 id="quiz-title" className="font-headline text-headline-md text-on-surface">
          {t(topic ? 'quiz.failed.topicTitle' : 'quiz.failed.title')}
        </h2>
        <p dir={dirOf(quiz.title)} className="max-w-xl text-body-lg text-on-surface [overflow-wrap:anywhere]">
          {quiz.title}
        </p>
        <p className="max-w-md text-body-lg text-on-surface-variant">{topic ? t('quiz.failed.topic') : problemText(problem, kindOf(quiz))}</p>
        {/* A lecture without text fails every time: there is nothing to try again. */}
        {isFinal(problem) && (quiz.source === 'EXISTING' || quiz.source === 'SCOPE') ? (
          <Link to={origin.to} className={buttonClass({ className: 'mt-3 min-h-11' })}>
            {origin.label}
          </Link>
        ) : busy && file && upload ? (
          <div className="mt-3 w-full max-w-sm text-start">
            <SendingFile progress={upload} />
          </div>
        ) : (
          <div className="mt-3 flex w-full flex-wrap justify-center gap-3 max-sm:flex-col">
            {!topic && retry}
            <Button variant={retry && !topic ? 'secondary' : 'primary'} icon={file ? 'upload' : 'edit'} className="min-h-11" disabled={busy} onClick={change}>
              {t(file ? 'quiz.failed.changeFile' : topic ? 'quiz.failed.changeTopic' : 'quiz.failed.change')}
            </Button>
            {topic && retry}
          </div>
        )}
        <Problem quiz={quiz} state={replace.state} />
      </section>
    </div>
  );
}
