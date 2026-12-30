import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useCurrentUser } from '../auth/guards';
import { subscribeSessionEnded } from '../auth/session';
import { getNotifications } from './api';
import { toLines } from './kinds';
import { readHere } from './readHere';

const CHECK_EVERY_MS = 60_000;

/** The notifications as lines. Checked now, every minute while the tab is visible, and when it is visible again after longer. */
export function useNotifications() {
  const { user } = useCurrentUser();
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['notifications', user.user_id],
    queryFn: ({ signal }) => getNotifications(signal),
    networkMode: 'always',
    retry: false, // the next check is a minute away
    staleTime: CHECK_EVERY_MS,
    refetchInterval: CHECK_EVERY_MS, // not in a hidden tab
    refetchOnWindowFocus: ({ state }) => (Date.now() - Math.max(state.dataUpdatedAt, state.errorUpdatedAt) > CHECK_EVERY_MS ? 'always' : false),
  });
  const read = useSyncExternalStore(readHere.subscribe, readHere.get);
  useEffect(() => subscribeSessionEnded(readHere.reset), []);
  const lines = useMemo(() => data && toLines(data, read), [data, read]);
  const unread = lines?.filter((line) => line.unread).flatMap((line) => line.ids) ?? [];
  /** The newest list, unless it is on its way. */
  const check = () => void refetch({ cancelRefetch: false });
  return { lines, unread, failed: isError && !data, checking: isFetching, check };
}
