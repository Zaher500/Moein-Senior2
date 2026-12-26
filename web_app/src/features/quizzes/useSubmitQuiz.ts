import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { useCurrentUser } from '../auth/guards';
import { submitQuiz } from './api';
import { resultOf } from './attemptResult';
import { rememberSubmit, wasSubmitted } from './deviceStorage';
import { resultQuery } from './queries';
import { useFrom, type FromState } from './QuizFrame';
import { attemptStore, isAttemptOpen, type AttemptState } from './attemptStore';

/** What the result page is told by whoever opens it. */
export interface ResultState extends FromState {
  /** Just submitted here: the score may move in. */
  fresh?: true;
  /** Submitted (or deleted) in another tab or on another device. */
  notice?: 'elsewhere';
}

/** The notice for an attempt found closed: none when it was submitted from this tab, only its answer was lost. */
export const noticeFor = (userId: string, attemptId: string): Pick<ResultState, 'notice'> => (wasSubmitted(userId, attemptId) ? {} : { notice: 'elsewhere' });

export const resultPath = (quizId: string, attemptId: string) => `/quizzes/${quizId}/results/${attemptId}`;

export type SubmitStep =
  | null
  /** Waiting for answers on their way. */
  | 'saving'
  /** They could not be saved. */
  | 'unsaved'
  | 'confirm'
  | 'submitting'
  /** No answer, several times. */
  | 'failed';

/** Without an answer it is sent again: the server submits an attempt once, and then answers with its result. */
const REPEAT_AFTER_MS = [1_000, 3_000];

/** Submitting an attempt whose questions are all answered. */
export function useSubmitQuiz(attempt: AttemptState) {
  const { attemptId, quizId, closed } = attempt;
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<SubmitStep>(null);
  const from = useFrom();
  const finished = useRef(false);

  const showResult = (state: ResultState) => {
    if (finished.current) return;
    finished.current = true;
    attemptStore.close(attemptId);
    void navigate(resultPath(quizId, attemptId), { replace: true, state: { ...state, ...from } });
  };

  const ask = async () => {
    setStep('saving');
    const saved = await attemptStore.flush(attemptId);
    // Submitted or deleted elsewhere: the result page opens, and there is nothing to ask.
    if (!saved && attemptStore.get(attemptId)?.closed) return setStep(null);
    setStep(saved ? 'confirm' : 'unsaved');
  };

  const submit = async () => {
    setStep('submitting');
    const before = wasSubmitted(user.user_id, attemptId);
    rememberSubmit(user.user_id, attemptId, true);
    for (let tries = 0; ; tries++) {
      try {
        queryClient.setQueryData(queryKeys.quizzes.result(attemptId), resultOf(await submitQuiz(quizId, attemptId)));
        void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.lists() });
        return showResult({ fresh: true });
      } catch (error) {
        const status = isApiError(error) ? error.status : 400;
        if (status === 401) return; // the session is over
        if (status === 404) return showResult({ notice: 'elsewhere' }); // deleted: the result page says so
        const lost = status === 0 || status >= 500;
        // Refused at once: it was not submitted from here.
        if (!lost && !before && !tries) rememberSubmit(user.user_id, attemptId, false);
        if (!lost || tries >= REPEAT_AFTER_MS.length) return setStep('failed');
        await new Promise((resolve) => setTimeout(resolve, REPEAT_AFTER_MS[tries]));
      }
    }
  };

  // Submitted in another tab or on another device, or here when the answer was lost: found while saving, or on
  // coming back to this tab.
  // Its result is loaded first, so the page changes once.
  const onClosed = useEffectEvent(async () => {
    await queryClient.prefetchQuery(resultQuery(attemptId));
    const { error } = queryClient.getQueryState(queryKeys.quizzes.result(attemptId)) ?? {};
    const deleted = isApiError(error) && error.status === 404; // the result page says so
    showResult(deleted ? { notice: 'elsewhere' } : noticeFor(user.user_id, attemptId));
  });
  useEffect(() => {
    if (closed && step !== 'submitting') void onClosed();
  }, [closed, step]);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState === 'visible' && (await isAttemptOpen(attemptId)) === false) attemptStore.close(attemptId);
    };
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [attemptId]);

  return { step, ask, submit, cancel: useCallback(() => setStep(null), []) };
}
