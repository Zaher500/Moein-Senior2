import { createContext, useContext, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { FullPageLoader } from '../../app/boot/FullPageLoader';
import { ServiceUnavailable } from '../../app/boot/ServiceUnavailable';
import { isApiError } from '../../shared/api/errors';
import { safeRedirect } from '../../shared/lib/safeRedirect';
import type { MeResponse } from './api';
import { getLastEndReason, useSession, type Role } from './session';
import { useMe } from './useMe';

const CurrentUserContext = createContext<MeResponse | null>(null);

/** The confirmed user (from /api/me/). Only inside <RequireAuth>. */
export function useCurrentUser(): MeResponse {
  const me = useContext(CurrentUserContext);
  if (!me) throw new Error('useCurrentUser must be used inside <RequireAuth>');
  return me;
}

export const ADMIN_ROLES: readonly Role[] = ['ADMIN', 'MAIN_ADMIN'];

/** Logged-in pages. Keeps the return path; waits for /api/me/ before rendering. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  const me = useMe();

  if (!session) {
    const next = `${location.pathname}${location.search}`;
    // After a manual logout, after deleting the account, or from "/", a return path adds nothing.
    const reason = getLastEndReason();
    const to = reason === 'manual' || reason === 'deleted' || reason === 'passwordChanged' || next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
    return <Navigate to={to} replace />;
  }
  if (me.isPending) return <FullPageLoader />;
  if (me.isError) {
    // A 401 has already ended the session (the API client did it); the redirect follows.
    if (isApiError(me.error) && me.error.status === 401) return <FullPageLoader />;
    return <ServiceUnavailable onRetry={() => void me.refetch()} retrying={me.isFetching} />;
  }
  return <CurrentUserContext.Provider value={me.data}>{children ?? <Outlet />}</CurrentUserContext.Provider>;
}

/** Login, sign-up and verify pages: a logged-in user goes on to where they were heading. */
export function RequireGuest({ children }: { children?: ReactNode }) {
  const session = useSession();
  const [params] = useSearchParams();
  // Same target the login form navigates to, so the two redirects never disagree.
  if (session) return <Navigate to={safeRedirect(params.get('next'))} replace />;
  return children ?? <Outlet />;
}

/** Inside <RequireAuth>: only these roles; others go home, or to `to`. */
export function RequireRole({ roles, to = '/', children }: { roles: readonly Role[]; to?: string; children: ReactNode }) {
  const { user } = useCurrentUser();
  if (!roles.includes(user.role)) return <Navigate to={to} replace />;
  return children;
}
