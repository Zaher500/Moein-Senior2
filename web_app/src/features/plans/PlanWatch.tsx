import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { useToast, whenToastFits } from '../../shared/ui/Toast';
import { useCurrentUser } from '../auth/guards';
import { useMaking, waitingPath } from './making';
import { planQuery } from './queries';
import { usePlanJob, useSettle, type JobState } from './usePlanJob';

/** Long enough to be noticed by someone who is reading. */
const TOAST_MS = 15_000;

/** In the shell while a plan is being made: says once when it is ready, or could not be made. The waiting page says it itself. */
export function PlanWatch() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { pathname } = useLocation();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const settle = useSettle(user.user_id);
  const known = useMaking(user.user_id);
  const making = known?.over ? null : known;
  const path = making && waitingPath(making);
  const { data: state } = usePlanJob(making?.jobId, making);

  const tell = useEffectEvent(async (ended: JobState, stopped: () => boolean) => {
    if (ended.kind === 'ready') {
      // Deleted already, on another device: nothing to open.
      const gone = await queryClient.fetchQuery(planQuery(ended.planId)).then(() => false, (error: unknown) => isApiError(error) && error.status === 404);
      if (stopped()) return;
      settle(making?.jobId, ended);
      if (gone) return;
      toast.show({ tone: 'success', message: t('newPlan.watch.ready'), durationMs: TOAST_MS, action: { label: t('newPlan.watch.open'), icon: 'calendarToday', onClick: () => void navigate(`/study-plans/${ended.planId}`) } });
    } else {
      const to = path!;
      settle(making?.jobId, ended);
      toast.show({ tone: 'info', message: t(ended.kind === 'noTime' ? 'newPlan.watch.noTime' : 'newPlan.watch.failed'), durationMs: TOAST_MS, action: { label: t('newPlan.watch.show'), icon: 'calendarToday', onClick: () => void navigate(to) } });
    }
  });
  const ended = !!path && path !== pathname && state && state.kind !== 'waiting' ? state : null;
  useEffect(() => {
    if (!ended) return;
    let stopped = false;
    const stop = whenToastFits(() => void tell(ended, () => stopped));
    return () => {
      stopped = true;
      stop();
    };
  }, [ended]);
  return null;
}
