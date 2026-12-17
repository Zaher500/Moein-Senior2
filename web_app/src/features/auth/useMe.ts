import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { getMe } from './api';
import { useSession } from './session';

/** GET /api/me/: the source of truth for the user and role (the JWT is only a hint). */
export function useMe() {
  const session = useSession();
  return useQuery({
    queryKey: queryKeys.auth.me(session?.claims.userId ?? 'anonymous'),
    queryFn: ({ signal }) => getMe(signal),
    enabled: session !== null,
    staleTime: 5 * 60_000, // profile rarely changes; refetched on the next app start
  });
}
