import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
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
import { startAttempt } from './api';
import type { AttemptResult } from './attemptResult';
import { attemptStore } from './attemptStore';
import { useAttemptResult, useQuiz } from './queries';
import { CARD_CLASS, QUIZ_PAGE_CLASS, QuizNotice, useOrigin } from './QuizFrame';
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
  const result = useAttemptResult(quizId, attemptId, valid);
  const enter = useContentEnter(!!result.data);
  const { notice } = (useLocation().state as ResultState | null) ?? {};
  if (!valid || result.data === null) return <QuizNotice icon="searchOff" title={t('quiz.resultNotFound.title')} body={t('quiz.resultNotFound.body')} />;
  if (result.data) return <Result result={result.data} enter={enter} />;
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

function Result({ result, enter }: { result: AttemptResult; enter: string | undefined }) {
  const { t, i18n } = useTranslation();
  const { quizId, details, percentage } = result;
  const { fresh, notice } = (useLocation().state as ResultState | null) ?? {};
  const [draw] = useState(!!fresh);
  // A kept result knows where its quiz belongs; a score alone does not.
  const quiz = useQuiz(quizId, !details);
  const origin = useOrigin(details ? { lecture_id: details.lectureId, course_id: details.courseId } : quiz.data);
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
          {details && <p className="text-body-lg text-on-surface">{t('quiz.result.correct', { score: details.score, total: details.total })}</p>}
          <p className="text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
            <bdi dir={dirOf(result.title)}>{result.title}</bdi> · {t('quiz.result.submittedOn', { date: formatLongDate(result.submittedAt, i18n.language) })}
          </p>
          <Again quizId={quizId} deleted={isApiError(quiz.error) && quiz.error.status === 404} main={!allRight}>
            <Link to={origin.to} className={buttonClass({ variant: allRight ? 'primary' : 'secondary' })}>
              {origin.label}
            </Link>
          </Again>
        </div>
      </section>
      {details ? <ReviewList items={details.items} /> : notice !== 'lost' && <Banner tone="info">{t('quiz.result.scoreOnly')}</Banner>}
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
  const [state, setState] = useState<'idle' | 'starting' | 'error' | 'deleted'>('idle');
  const gone = deleted || state === 'deleted';
  const start = async () => {
    setState('starting');
    try {
      const attempt = await startAttempt(quizId);
      attemptStore.open(attempt);
      await navigate(`/quizzes/${quizId}`, { state: { attemptId: attempt.attempt_id } satisfies QuizPageState });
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
