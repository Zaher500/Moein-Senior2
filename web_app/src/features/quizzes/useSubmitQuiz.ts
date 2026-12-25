import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { useCurrentUser } from '../auth/guards';
import { submitQuiz, type Quiz } from './api';
import { keepResult, resultOf } from './attemptResult';
import { attemptStore, isAttemptOpen, type AttemptState } from './attemptStore';

/** What the result page is told by whoever opens it. */
export interface ResultState {
  /** Just submitted here: the score may move in. */
  fresh?: true;
  /** Submitted, but not seen here: its answer was lost, or it happened in another tab or on another device. */
  notice?: 'lost' | 'elsewhere';
}

export const resultPath = (quizId: string, attemptId: string) => `/quizzes/${quizId}/results/${attemptId}`;

export type SubmitStep =
  | null
  /** Waiting for answers on their way. */
  | 'saving'
  /** They could not be saved. */
  | 'unsaved'
  | 'confirm'
  | 'submitting'
  /** No answer, and the attempt is still open. */
  | 'notReceived'
  /** No answer, and the server cannot say what happened. */
  | 'unknown';

/** Submitting an attempt whose questions are all answered. */
export function useSubmitQuiz(quiz: Quiz, attempt: AttemptState) {
  const { attemptId, quizId, closed } = attempt;
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<SubmitStep>(null);
  /** An earlier submit got no answer: if it turns out to be submitted, it was that one. */
  const sent = useRef(false);
  const finished = useRef(false);

  const showResult = (state: ResultState) => {
    if (finished.current) return;
    finished.current = true;
    attemptStore.close(attemptId);
    void navigate(resultPath(quizId, attemptId), { replace: true, state });
  };

  const ask = async () => {
    setStep('saving');
    const saved = await attemptStore.flush(attemptId);
    setStep(saved ? 'confirm' : 'unsaved');
  };

  const submit = async () => {
    setStep('submitting');
    try {
      const result = resultOf(quiz, await submitQuiz(quizId));
      keepResult(user.user_id, result);
      queryClient.setQueryData(queryKeys.quizzes.result(attemptId), result);
      showResult({ fresh: true });
    } catch (error) {
      if (isApiError(error) && error.status === 401) return; // the session is over
      if (!isApiError(error) || error.status === 0 || error.status >= 500) sent.current = true;
      const open = await isAttemptOpen(attemptId);
      if (open === false) showResult({ notice: sent.current ? 'lost' : 'elsewhere' });
      else setStep(open ? 'notReceived' : 'unknown');
    }
  };

  // Submitted in another tab or on another device: found while saving, or on coming back to this tab.
  const onClosed = useEffectEvent(() => showResult({ notice: sent.current ? 'lost' : 'elsewhere' }));
  useEffect(() => {
    if (closed && step !== 'submitting') onClosed();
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
