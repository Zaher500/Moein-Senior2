import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { dirOf } from '../../shared/lib/textDirection';
import { isUuid } from '../../shared/lib/uuid';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Skeleton } from '../../shared/ui/Skeleton';
import { startAttempt, type Quiz } from './api';
import type { AttemptResult } from './attemptResult';
import { attemptStore } from './attemptStore';
import { useAttemptResult, useQuiz } from './queries';
import { DeletingQuiz } from './DeletingQuiz';
import { quizDeletes } from './quizDeletes';
import { CARD_CLASS, QUIZ_PAGE_CLASS, QuizNotice, useFrom, useOrigin } from './QuizFrame';
import type { QuizPageState } from './QuizPage';
import { ReviewList } from './ReviewList';
import { ScoreRing } from './ScoreRing';
import type { ResultState } from './useSubmitQuiz';

/** /quizzes/:quizId/results/:attemptId */
export function ResultPage() {
  const { quizId = '', attemptId = '' } = useParams();
  return <ResultPageContent key={attemptId} quizId={quizId} attemptId={attemptId} />;
}

function ResultPageContent({ quizId, attemptId }: { quizId: string; attemptId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const valid = isUuid(quizId) && isUuid(attemptId);
  const result = useAttemptResult(attemptId, valid);
  // Where the quiz belongs. Without an answer the result is shown all the same.
  const quiz = useQuiz(quizId, valid);
  const ready = !!result.data && (!!quiz.data || quiz.failureCount > 0);
  const enter = useContentEnter(ready);
  const from = useFrom();
  const { notice } = (useLocation().state as ResultState | null) ?? {};
  const deleting = useSyncExternalStore(quizDeletes.subscribe, quizDeletes.getSnapshot).get(quizId);
  const status = isApiError(result.error) ? result.error.status : 0;
  if (deleting) return <DeletingQuiz item={deleting} />;
  // Not submitted yet: the quiz itself is the place to go on.
  if (status === 409) return <Navigate to={`/quizzes/${quizId}`} replace state={from} />;
  if (status === 404 && notice) return <QuizNotice icon="searchOff" title={t('quiz.gone.title')} body={t('quiz.gone.body')} />;
  if (!valid || status === 404 || (result.data && result.data.quizId !== quizId)) return <QuizNotice icon="searchOff" title={t('quiz.resultNotFound.title')} body={t('quiz.resultNotFound.body')} />;
  if (ready) return <Result result={result.data!} quiz={quiz.data} deleted={isApiError(quiz.error) && quiz.error.status === 404} enter={enter} />;
  return (
    <div className={QUIZ_PAGE_CLASS}>
      {result.isError ? (
        <Banner
          tone="error"
          action={
            <Button variant="secondary" size="sm" icon="refresh" loading={result.isFetching} onClick={() => void result.refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          <p className="font-medium">{t('quiz.result.loadError')}</p>
          <p>{errorText(describeError(result.error))}</p>
        </Banner>
      ) : (
        <>
          {/* Already here, so that the score does not move down when it arrives. */}
          {notice && <Banner tone="info">{t(`quiz.result.${notice}`)}</Banner>}
          <div aria-busy="true" className={cn(CARD_CLASS, 'flex flex-col items-center gap-6 p-6 sm:flex-row sm:p-8')}>
            <span role="status" className="sr-only">
              {t('quiz.result.loading')}
            </span>
            <Skeleton className="size-32 rounded-full! sm:size-36" />
            <div className="flex w-full flex-1 flex-col gap-3 max-sm:items-center">
              <Skeleton className="h-7 w-2/3" />
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="mt-2 h-10 w-40" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** One calm sentence: what the student knows, and what is left. */
function sentenceOf(percentage: number) {
  if (percentage >= 100) return 'quiz.result.all';
  if (percentage >= 85) return 'quiz.result.high';
  if (percentage >= 60) return 'quiz.result.good';
  return percentage >= 40 ? 'quiz.result.middle' : 'quiz.result.low';
}

function Result({ result, quiz, deleted, enter }: { result: AttemptResult; quiz: Quiz | undefined; deleted: boolean; enter: string | undefined }) {
  const { t, i18n } = useTranslation();
  const { quizId, percentage } = result;
  const { fresh, notice } = (useLocation().state as ResultState | null) ?? {};
  const [draw] = useState(!!fresh);
  const origin = useOrigin(quiz);
  const rounded = Math.round(percentage);
  /** Nothing left to learn here: the way on is the main button, not the same quiz again. */
  const allRight = percentage >= 100;
  return (
    <div className={cn(QUIZ_PAGE_CLASS, enter)}>
      {notice && <Banner tone="info">{t(`quiz.result.${notice}`)}</Banner>}
      <section aria-labelledby="result-title" className={cn(CARD_CLASS, 'flex flex-col items-center gap-6 p-6 text-center sm:flex-row sm:gap-8 sm:p-8 sm:text-start')}>
        <ScoreRing percentage={percentage} draw={draw} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 self-stretch">
          <h2 id="result-title" className="font-headline text-headline-md text-on-surface">
            <span className="sr-only">{t('quiz.result.score', { percentage: rounded })}. </span>
            {t(sentenceOf(percentage))}
          </h2>
          <p className="text-body-lg text-on-surface">{t('quiz.result.correct', { score: result.score, total: result.total })}</p>
          <p className="text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
            <bdi dir={dirOf(result.title)}>{result.title}</bdi> · {t('quiz.result.submittedOn', { date: formatLongDate(result.submittedAt, i18n.language) })}
          </p>
          <Again quizId={quizId} deleted={deleted} main={!allRight}>
            <Link to={origin.to} className={buttonClass({ variant: allRight ? 'primary' : 'secondary' })}>
              {origin.label}
            </Link>
          </Again>
        </div>
      </section>
      <ReviewList items={result.items} />
      <p role="status" className="sr-only">
        {draw ? t('quiz.result.score', { percentage: rounded }) : ''}
      </p>
    </div>
  );
}

/** "Take it again": the same questions in a new attempt, opened at once. `main`: it is the highlighted button. */
function Again({ quizId, deleted, main, children }: { quizId: string; deleted: boolean; main: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const from = useFrom();
  const [state, setState] = useState<'idle' | 'starting' | 'error' | 'deleted'>('idle');
  const gone = deleted || state === 'deleted';
  const start = async () => {
    setState('starting');
    try {
      const attempt = await startAttempt(quizId);
      attemptStore.open(attempt);
      await navigate(`/quizzes/${quizId}`, { state: { attemptId: attempt.attempt_id, ...from } satisfies QuizPageState });
    } catch (error) {
      setState(isApiError(error) && error.status === 404 ? 'deleted' : 'error');
    }
  };
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
        {!main && children}
        {!gone && (
          <Button variant={main ? 'primary' : 'secondary'} icon="refresh" loading={state === 'starting'} onClick={() => void start()}>
            {t('quiz.result.again')}
          </Button>
        )}
        {main && children}
        <p className="text-body-md text-on-surface-variant max-sm:basis-full">{t(gone ? 'quiz.result.deleted' : 'quiz.result.againHint')}</p>
      </div>
      {state === 'error' && (
        <Banner tone="error" className="mt-2 text-start">
          {t('quiz.result.againError')}
        </Banner>
      )}
    </>
  );
}
