import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Navigate } from 'react-router';
import { readWaiting, removeOldResults, subscribeWaiting, unsavedAttempts } from '../../features/quizzes/deviceStorage';
import { isMaking, subscribeMaking } from '../../features/plans/deviceStorage';
import { ADMIN_ROLES, useCurrentUser } from '../../features/auth/guards';
import { BellIcon } from '../../features/notifications/BellIcon';
import { whenSettled } from '../../shared/lib/usePageEnter';
import { AccountMenu } from './AccountMenu';
import { ShellFrame } from './ShellFrame';
import { SidebarContent } from './SidebarContent';

// A function, as in router.tsx: the build then keeps all that the chunk exports (see notificationsChunk.ts).
const bellChunk = () => import('../../features/notifications/notificationsChunk');

/** The student's pages: the frame with their menu, the bell and the account menu. Admins are sent to their own area. */
export function AppShell() {
  const { user } = useCurrentUser();
  useEffect(removeOldResults, []);
  // Quiz answers an earlier visit could not send.
  useEffect(() => {
    if (unsavedAttempts(user.user_id).length) void import('../../features/quizzes/attemptStore').then((store) => store.sendUnsavedAnswers()).catch(() => {});
  }, [user.user_id]);

  // While a quiz is being prepared, someone says when it is ready. That code comes only then.
  const waiting = useSyncExternalStore(subscribeWaiting, () => readWaiting(user.user_id).length > 0);
  const [QuizWatch, setQuizWatch] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (waiting && !QuizWatch) void import('../../features/quizzes/quizzesChunk').then((quizzes) => setQuizWatch(() => quizzes.QuizWatch)).catch(() => {});
  }, [waiting, QuizWatch]);
  // The same for a study plan.
  const making = useSyncExternalStore(subscribeMaking, () => isMaking(user.user_id));
  const [PlanWatch, setPlanWatch] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (making && !PlanWatch) void import('../../features/plans/newPlanChunk').then((plans) => setPlanWatch(() => plans.PlanWatch)).catch(() => {});
  }, [making, PlanWatch]);

  // The bell comes after the page: until then its picture holds its place, so nothing in the header moves.
  const queryClient = useQueryClient();
  const [Bell, setBell] = useState<ComponentType | null>(null);
  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      bellChunk().then(
        (notifications) => setBell(() => notifications.NotificationBell),
        () => (again = setTimeout(load, 60_000)), // no connection
      );
    const cancel = whenSettled(() => queryClient.isFetching() > 0, () => void load());
    return () => {
      cancel();
      clearTimeout(again);
    };
  }, [queryClient]);

  if (ADMIN_ROLES.includes(user.role)) return <Navigate to="/admin" replace />;

  return (
    <>
      <ShellFrame
        Sidebar={SidebarContent}
        tools={
          <>
            {Bell ? (
              <Bell />
            ) : (
              <span className="flex size-10 items-center justify-center text-on-surface">
                <BellIcon />
              </span>
            )}
            <AccountMenu />
          </>
        }
      />
      {QuizWatch && <QuizWatch />}
      {PlanWatch && <PlanWatch />}
    </>
  );
}
