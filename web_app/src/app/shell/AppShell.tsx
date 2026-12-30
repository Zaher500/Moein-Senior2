import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useLocation } from 'react-router';
import { readWaiting, removeOldResults, subscribeWaiting, unsavedAttempts } from '../../features/quizzes/deviceStorage';
import { isMaking, subscribeMaking } from '../../features/plans/deviceStorage';
import { ADMIN_ROLES, useCurrentUser } from '../../features/auth/guards';
import { BellIcon } from '../../features/notifications/BellIcon';
import { usePageEnter } from '../../shared/lib/usePageEnter';
import { Icon } from '../../shared/ui/Icon';
import { resetToastSpace } from '../../shared/ui/Toast';
import { pageOf } from '../pageOf';
import { usePageTitleKey } from '../routeMeta';
import { AccountMenu } from './AccountMenu';
import { DRAWER_ID, NavDrawer } from './NavDrawer';
import { SidebarContent } from './SidebarContent';
import { whenSettled } from './whenSettled';

const DESKTOP_QUERY = '(min-width: 1024px)';
const MAIN_ID = 'main-content';
// A function, as in router.tsx: the build then keeps all that the chunk exports (see notificationsChunk.ts).
const bellChunk = () => import('../../features/notifications/notificationsChunk');

/**
 * Student layout: sidebar (inline-start: right in RTL, left in LTR; 256 px from 1024 px up,
 * a drawer below), header with the page title (the page's only h1), the bell and the account menu.
 * Admins are sent to their own area.
 */
export function AppShell() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const titleKey = usePageTitleKey();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  usePageEnter(main, pageOf(pathname));
  useEffect(resetToastSpace, [pathname]);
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

  const restoreFocus = useRef(false);
  const closeDrawer = useCallback((returnFocus: boolean) => {
    restoreFocus.current = returnFocus;
    setDrawerOpen(false);
  }, []);
  // Return focus only after the page is no longer inert: browsers refuse focus inside `inert`.
  useEffect(() => {
    if (!drawerOpen && restoreFocus.current) {
      restoreFocus.current = false;
      toggle.current?.focus();
    }
  }, [drawerOpen]);

  // Growing past 1024 px swaps the drawer for the fixed sidebar.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => {
      if (media.matches) setDrawerOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  if (ADMIN_ROLES.includes(user.role)) return <Navigate to="/admin" replace />;

  const skipToContent = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault(); // keep the URL clean; the router does not handle #hash targets
    document.getElementById(MAIN_ID)?.focus();
  };

  return (
    <div data-shell="" className="min-h-dvh bg-background lg:flex">
      <a
        href={`#${MAIN_ID}`}
        onClick={skipToContent}
        inert={drawerOpen}
        className="sr-only z-50 rounded-md bg-primary px-4 py-2.5 text-label-lg text-on-primary focus:not-sr-only focus:fixed focus:start-4 focus:top-4"
      >
        {t('shell.skipToContent')}
      </a>

      <div className="sticky top-0 hidden h-dvh w-64 shrink-0 overflow-y-auto border-e border-outline-variant bg-surface p-5 lg:block">
        <SidebarContent />
      </div>

      <NavDrawer open={drawerOpen} onClose={closeDrawer}>
        <SidebarContent onNavigate={() => closeDrawer(false)} />
      </NavDrawer>
      {QuizWatch && <QuizWatch />}
      {PlanWatch && <PlanWatch />}

      {/* overflow-clip: the page sliding in (usePageEnter) never makes the page wider or taller, so no
          scrollbar flashes. Clip, unlike hidden, is no scroll container: the sticky header still sticks. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-clip" inert={drawerOpen}>
        <header className="sticky top-0 z-20 flex items-center justify-between gap-4 max-[22.5rem]:gap-1 border-b border-outline-variant bg-surface px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3 max-[22.5rem]:gap-2">
            <button
              ref={toggle}
              type="button"
              aria-label={t('shell.openMenu')}
              aria-expanded={drawerOpen}
              aria-controls={drawerOpen ? DRAWER_ID : undefined}
              onClick={() => setDrawerOpen(true)}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-outline-variant text-on-surface hover:bg-surface-container-low lg:hidden"
            >
              <Icon name="menu" />
            </button>
            {titleKey && <h1 className="truncate-text font-headline text-headline-md text-on-surface max-[22.5rem]:text-headline-sm">{t(titleKey)}</h1>}
          </div>
          <div className="flex shrink-0 items-center gap-1 max-[22.5rem]:gap-0 sm:gap-2">
            {Bell ? (
              <Bell />
            ) : (
              <span className="flex size-10 items-center justify-center text-on-surface">
                <BellIcon />
              </span>
            )}
            <AccountMenu />
          </div>
        </header>
        {/* Same inline padding as the header, so page content starts under the h1. Pages keep their own max width.
            The bottom padding leaves room for toasts (Toast.tsx); transition-none: it must count at once. */}
        <main ref={main} id={MAIN_ID} tabIndex={-1} className="flex-1 px-4 pt-6 pb-[calc(1.5rem+var(--toast-space,0px))] transition-none outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-[calc(2rem+var(--toast-space,0px))]">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
