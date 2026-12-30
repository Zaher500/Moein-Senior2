import { useQuery, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { getMe } from './api';
import { getSession, useSession, type Session } from './session';

const meQuery = (session: Session | null) => ({
  queryKey: queryKeys.auth.me(session?.claims.userId ?? 'anonymous'),
  queryFn: ({ signal }: { signal: AbortSignal }) => getMe(signal),
  staleTime: 5 * 60_000, // profile rarely changes; refetched on the next app start
});

/** GET /api/me/: the source of truth for the user and role (the JWT is only a hint). */
export function useMe() {
  const session = useSession();
  return useQuery({ ...meQuery(session), enabled: session !== null });
}

/** At startup: asks while the first page's code is still loading. useMe() then waits for this same request. */
export function askForMe(queryClient: QueryClient): void {
  const session = getSession();
  if (session) void queryClient.prefetchQuery(meQuery(session));
}
