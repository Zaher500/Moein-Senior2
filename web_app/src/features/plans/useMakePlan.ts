import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useToast } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import type { PlanDraft } from './draft';
import { makePlan, useSendingPlan, type MakeOutcome } from './makePlan';

export type MakeProblem = Extract<MakeOutcome, { problem: string }>['problem'];

/** One press sends one request. What came of it is said here, or in a toast when the student has left the page. */
export function useMakePlan() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const navigate = useNavigate();
  const toast = useToast();
  const sending = useSendingPlan();
  const [problem, setProblem] = useState<MakeProblem | null>(null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  /** Undefined when nobody is here any more. */
  const make = async (draft: PlanDraft, today: string): Promise<MakeOutcome | undefined> => {
    setProblem(null);
    const outcome = await makePlan(user.user_id, draft, today);
    if (here.current) {
      if ('problem' in outcome) setProblem(outcome.problem);
      return outcome;
    }
    const state = 'notReady' in outcome ? { notReady: outcome.notReady } : undefined;
    const message = 'problem' in outcome ? t(`newPlan.problems.${outcome.problem}`) : 'notReady' in outcome ? t('newPlan.watch.failed') : null;
    if (message) toast.show({ tone: 'error', message, action: { label: t('newPlan.watch.show'), onClick: () => void navigate('/study-plans/new?step=3', { state }) } });
  };
  return { sending, problem, make, forgetProblem: () => setProblem(null) };
}
