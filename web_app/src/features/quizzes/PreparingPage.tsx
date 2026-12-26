import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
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
import type { Quiz, QuizChoices } from './api';
import { createQuiz, type CreateProblem } from './create';
import { problemText, type QuizFormStart } from './CreateQuizDialog';
import { forgetWaiting, readChoices, readWaiting } from './deviceStorage';
import { showPreparing } from './preparing';
import { CARD_CLASS, OriginLink, QUIZ_PAGE_CLASS, useOrigin } from './QuizFrame';

const MINUTE = 60_000;
const LONG_AFTER_MS = 3 * MINUTE;
const LATE_AFTER_MS = 10 * MINUTE;

/** What the lecture and course pages are told when the choices are to be changed there. */
export interface QuizFormState {
  createQuiz: QuizFormStart;
}

/**
 * Making a quiz again in the place of one that failed or is very late: with the same choices when this
 * browser still knows them, else in the form. `replacing`: the old quiz is being removed, or is gone
 * already, so its page must not ask for it any more.
 */
export function useReplaceQuiz(quizId: string) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const toast = useToast();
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
    const outcome = await createQuiz(user.user_id, choices, quizId);
    void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
    if ('problem' in outcome) {
      if (!here.current) toast.show({ tone: 'error', message: t(problemText(outcome.problem, choices.kind === 'exam')) });
      return setState(outcome.problem);
    }
    showPreparing(queryClient, user.user_id, outcome);
    if (outcome.ready) return setState('idle');
    // If the student left, nothing takes them away from where they are (QuizWatch tells when it is ready).
    if (here.current) void navigate(`/quizzes/${outcome.quizId}`, { replace: true });
  };
  return { state, again, replacing: state !== 'idle' && state !== 'notReplaced' };
}
type Replace = ReturnType<typeof useReplaceQuiz>;

/** The buttons of both pages: with the same choices, or after changing them. */
function useAgain(quiz: Quiz, replace: Replace) {
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const origin = useOrigin(quiz);
  const choices = readChoices(user.user_id, quiz.quiz_id);
  const change = () => {
    const initial: Partial<QuizChoices> = choices ?? { kind: quiz.source === 'SCOPE' ? 'topic' : quiz.source === 'EXAM' ? 'exam' : 'lecture', count: quiz.num_questions };
    void navigate(origin.to, { state: { createQuiz: { initial, replaces: quiz.quiz_id } } satisfies QuizFormState });
  };
  return { again: () => (choices ? void replace.again(choices) : change()), change };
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
  const age = now - since;
  const stage = age >= LATE_AFTER_MS ? 'late' : age >= LONG_AFTER_MS ? 'long' : quiz.status === 'PROCESSING' ? 'writing' : 'queued';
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

function Problem({ quiz, state }: { quiz: Quiz; state: Replace['state'] }) {
  const { t } = useTranslation();
  if (state === 'idle' || state === 'creating') return null;
  return (
    <Banner tone="error" className="mt-5 max-w-lg text-start">
      {t(problemText(state, quiz.source === 'EXAM'))}
    </Banner>
  );
}

/** The service's own words are for its developers. Only what helps the student is told. */
function reasonOf({ error, source }: Quiz): 'noText' | 'topic' | 'body' {
  if (/no (usable )?text/i.test(error ?? '')) return 'noText';
  return source === 'SCOPE' ? 'topic' : 'body';
}

export function FailedPage({ quiz, replace }: { quiz: Quiz; replace: Replace }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { again, change } = useAgain(quiz, replace);
  const origin = useOrigin(quiz);
  const reason = reasonOf(quiz);
  const exam = quiz.source === 'EXAM';
  const busy = replace.state === 'creating';
  // Seen: no list needs to show it any more.
  useEffect(() => forgetWaiting(user.user_id, quiz.quiz_id), [user.user_id, quiz.quiz_id]);
  return (
    <div className={QUIZ_PAGE_CLASS}>
      <OriginLink origin={quiz} />
      <section aria-labelledby="quiz-title" className={cn(CARD_CLASS, 'content-enter flex flex-col items-center gap-3 px-6 py-10 text-center sm:py-14 short:py-8')}>
        <span className="mb-2 flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="error" size={28} />
        </span>
        <h2 id="quiz-title" className="font-headline text-headline-md text-on-surface">
          {t(reason === 'topic' ? 'quiz.failed.topicTitle' : 'quiz.failed.title')}
        </h2>
        <p dir={dirOf(quiz.title)} className="max-w-xl text-body-lg text-on-surface [overflow-wrap:anywhere]">
          {quiz.title}
        </p>
        <p className="max-w-md text-body-lg text-on-surface-variant">{t(reason === 'noText' && exam ? 'quiz.failed.noTextExam' : `quiz.failed.${reason}`)}</p>
        {/* A lecture without text fails every time: there is nothing to try again. */}
        {(reason === 'noText' && !exam) || quiz.source === 'FILE' ? (
          <Link to={origin.to} className={buttonClass({ className: 'mt-3 min-h-11' })}>
            {origin.label}
          </Link>
        ) : (
          <div className="mt-3 flex w-full flex-wrap justify-center gap-3 max-sm:flex-col">
            {reason === 'body' && (
              <Button icon="refresh" className="min-h-11" loading={busy} onClick={again}>
                {t('common.retry')}
              </Button>
            )}
            <Button variant={reason === 'body' ? 'secondary' : 'primary'} icon="edit" className="min-h-11" disabled={busy} onClick={change}>
              {t(reason === 'topic' ? 'quiz.failed.changeTopic' : 'quiz.failed.change')}
            </Button>
            {reason === 'topic' && (
              <Button variant="secondary" icon="refresh" className="min-h-11" loading={busy} onClick={again}>
                {t('common.retry')}
              </Button>
            )}
          </div>
        )}
        <Problem quiz={quiz} state={replace.state} />
      </section>
    </div>
  );
}
