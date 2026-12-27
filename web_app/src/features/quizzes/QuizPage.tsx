import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { dirOf } from '../../shared/lib/textDirection';
import { isUuid } from '../../shared/lib/uuid';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useCurrentUser } from '../auth/guards';
import { startAttempt, type InProgressAttempt, type Quiz } from './api';
import { attemptStore, isAttemptOpen, sendUnsavedAnswers } from './attemptStore';
import { forgetWaiting, readUnsaved, unsavedAttempts } from './deviceStorage';
import { useInProgress, useQuiz } from './queries';
import { FailedPage, PreparingPage, useReplaceQuiz } from './PreparingPage';
import { DeletingQuiz } from './DeletingQuiz';
import { quizDeletes } from './quizDeletes';
import { CARD_CLASS, OriginLink, QUIZ_PAGE_CLASS, QuizNotice, useFrom, type FromState } from './QuizFrame';
import { TakeQuiz } from './TakeQuiz';
import { noticeFor, resultPath, type ResultState } from './useSubmitQuiz';
import { viewQuiz } from './watchQuizzes';

/** What the result page passes on after "Take it again": the attempt it has just started. */
export interface QuizPageState extends FromState {
  attemptId?: string;
}

/** /quizzes/:quizId. Keyed: another quiz starts from its own start screen. */
export function QuizPage() {
  const { quizId = '' } = useParams();
  return <QuizPageContent key={quizId} quizId={quizId} />;
}

function QuizPageContent({ quizId }: { quizId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const passedOn = (useLocation().state as QuizPageState | null)?.attemptId;
  const [attemptId, setAttemptId] = useState(() => (passedOn && attemptStore.get(passedOn) ? passedOn : null));
  const attempt = useSyncExternalStore(attemptStore.subscribe, () => (attemptId ? attemptStore.get(attemptId) : undefined));
  const valid = isUuid(quizId);
  const replace = useReplaceQuiz(quizId);
  const quiz = useQuiz(quizId, valid && !replace.replacing);
  const inProgress = useInProgress(valid && !attemptId);
  const enter = useContentEnter(!!quiz.data && !!inProgress.data);
  /** Answers an earlier visit could not send. */
  const [leftOver] = useState(() => unsavedAttempts(user.user_id).find((stored) => stored.quizId === quizId)?.attemptId);
  const listed = !!inProgress.data;
  const submittedElsewhere = listed && !attemptId && leftOver !== undefined && !inProgress.data.some((other) => other.attempt_id === leftOver);

  const sendLeftOver = useEffectEvent(async () => {
    if (leftOver && (await sendUnsavedAnswers())) void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.inProgress() });
  });
  useEffect(() => {
    if (listed) void sendLeftOver();
  }, [listed]);

  // Open here: no message elsewhere in the app says that it is ready.
  useEffect(() => viewQuiz(quizId), [quizId]);
  const status = quiz.data?.status;
  useEffect(() => {
    if (status === 'READY' || status === 'FAILED') forgetWaiting(user.user_id, quizId);
  }, [status, user.user_id, quizId]);
  const deleting = useSyncExternalStore(quizDeletes.subscribe, quizDeletes.getSnapshot).get(quizId);
  const from = useFrom();
  if (deleting) return <DeletingQuiz item={deleting} />;
  if (!valid || (isApiError(quiz.error) && quiz.error.status === 404)) {
    return <QuizNotice icon="searchOff" title={t('quiz.notFound.title')} body={t('quiz.notFound.body')} />;
  }
  if (submittedElsewhere) return <Navigate to={resultPath(quizId, leftOver)} replace state={{ ...noticeFor(user.user_id, leftOver), ...from } satisfies ResultState} />;
  if (quiz.data && attempt) return <TakeQuiz key={attempt.attemptId} quiz={quiz.data} attempt={attempt} enter={attemptId !== passedOn} />;

  const failed = quiz.error ? quiz : inProgress.error ? inProgress : null;
  if (failed && !(quiz.data && inProgress.data)) {
    return (
      <div className={QUIZ_PAGE_CLASS}>
        <Banner
          tone="error"
          action={
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={quiz.isFetching || inProgress.isFetching}
              onClick={() => {
                if (quiz.isError) void quiz.refetch();
                if (inProgress.isError) void inProgress.refetch();
              }}
            >
              {t('common.retry')}
            </Button>
          }
        >
          <p className="font-medium">{t('quiz.loadError')}</p>
          <p>{errorText(describeError(failed.error))}</p>
        </Banner>
      </div>
    );
  }
  if (!quiz.data || !inProgress.data) return <Loading />;
  if (status === 'PENDING' || status === 'PROCESSING') return <PreparingPage quiz={quiz.data} replace={replace} />;
  if (status === 'FAILED' || !quiz.data.questions.length) return <FailedPage quiz={quiz.data} replace={replace} />;
  return <StartScreen quiz={quiz.data} open={inProgress.data.find((other) => other.quiz_id === quizId)} onOpened={setAttemptId} enter={enter} />;
}

function Loading() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className={QUIZ_PAGE_CLASS}>
      <span role="status" className="sr-only">
        {t('quiz.loading')}
      </span>
      <Skeleton className="h-8 w-40" />
      <div className={cn(CARD_CLASS, 'flex flex-col gap-4 p-6 sm:p-8')}>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="mt-2 h-11 w-40" />
      </div>
    </div>
  );
}

function StartScreen({ quiz, open, onOpened, enter }: { quiz: Quiz; open: InProgressAttempt | undefined; onOpened: (attemptId: string) => void; enter: string | undefined }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { from } = useFrom();
  const [state, setState] = useState<'idle' | 'opening' | 'error'>('idle');
  /** An attempt without an answer was left at once: for the student it is new. */
  const begun = !!open && (open.answered_questions > 0 || Object.keys(readUnsaved(user.user_id, open.attempt_id)).length > 0);
  const kinds = new Set(quiz.questions.map((question) => question.question_type));

  const begin = useCallback(async () => {
    setState('opening');
    try {
      let unsaved = {};
      if (open) {
        // Submitted meanwhile somewhere else: starting now would quietly begin a new attempt.
        if ((await isAttemptOpen(open.attempt_id)) === false) {
          void navigate(resultPath(quiz.quiz_id, open.attempt_id), { replace: true, state: { ...noticeFor(user.user_id, open.attempt_id), from } satisfies ResultState });
          return;
        }
        unsaved = readUnsaved(user.user_id, open.attempt_id);
      }
      const attempt = await startAttempt(quiz.quiz_id);
      attemptStore.open(attempt, unsaved);
      onOpened(attempt.attempt_id);
    } catch (error) {
      // Deleted on another device: its page says so.
      if (isApiError(error) && error.status === 404) return void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.detail(quiz.quiz_id) });
      setState('error');
    }
  }, [from, navigate, onOpened, open, queryClient, quiz.quiz_id, user.user_id]);

  const total = quiz.questions.length;
  return (
    <div className={cn(QUIZ_PAGE_CLASS, enter)}>
      <OriginLink origin={quiz} />
      <section aria-labelledby="quiz-title" className={cn(CARD_CLASS, 'flex flex-col gap-5 p-6 sm:p-8')}>
        <h2 id="quiz-title" dir={dirOf(quiz.title)} className="font-headline text-headline-md text-on-surface [overflow-wrap:anywhere] text-align-match-parent sm:text-headline-lg">
          {quiz.title}
        </h2>
        <ul className="flex flex-col gap-3 text-body-lg text-on-surface">
          <Fact icon="quiz">
            {t('quiz.questions', { count: total })} · {t(kinds.size > 1 ? 'quiz.types.mixed' : kinds.has('MCQ') ? 'quiz.types.mcq' : 'quiz.types.trueFalse')}
            {!begun && total < quiz.num_questions && <span className="block text-body-md text-on-surface-variant">{t('quiz.start.fewer', { asked: quiz.num_questions })}</span>}
          </Fact>
          <Fact icon="checkCircle">{t('quiz.start.saved')}</Fact>
        </ul>
        {begun && (
          <div className="flex max-w-md flex-col gap-2">
            <p className="text-label-lg text-on-surface">{t('quiz.start.progress', { answered: open.answered_questions, total })}</p>
            <ProgressBar label={t('quiz.take.progress')} value={(open.answered_questions / total) * 100} />
          </div>
        )}
        {state === 'error' && <Banner tone="error">{t('quiz.start.error')}</Banner>}
        <Button onClick={() => void begin()} loading={state === 'opening'} className="mt-1 min-h-12 px-6 sm:self-start">
          {t(state === 'error' ? 'common.retry' : begun ? 'quiz.start.continue' : 'quiz.start.start')}
        </Button>
      </section>
    </div>
  );
}

function Fact({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <Icon name={icon} size={20} className="mt-1 text-primary" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}
