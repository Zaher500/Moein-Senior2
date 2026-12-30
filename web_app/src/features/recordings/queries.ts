import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { queryKeys } from '../../shared/api/queryClient';
import { getTexts, listRecordings, type Recording } from './api';
import { checkDelay, stateOf } from './recording';

// Without a connection a request fails at once, so the page can say so.
const OFFLINE = { networkMode: 'always', refetchOnReconnect: true } as const;

/** It failed, also while it is tried again. */
export const failedOnce = (query: { failureCount: number; errorUpdateCount: number }) => query.failureCount > 0 || query.errorUpdateCount > 0;

export const listQuery = { ...OFFLINE, queryKey: queryKeys.recordings.list(), queryFn: ({ signal }: { signal: AbortSignal }) => listRecordings(signal) };

/**
 * The list, for both pages: it is small and has every state. It is looked at again while something is unfinished and
 * the tab is in sight, and at once when the student comes back to the tab.
 */
export const useRecordings = () =>
  useQuery({
    ...listQuery,
    staleTime: 0,
    refetchInterval: ({ state }) => checkDelay(state.data),
    refetchOnWindowFocus: ({ state }) => (checkDelay(state.data) ? 'always' : false),
  });

/** The texts, asked for once in each state that can change them. */
export function useTexts(recording: Recording | undefined) {
  const state = recording && stateOf(recording);
  return useQuery({
    ...OFFLINE,
    queryKey: queryKeys.recordings.texts(recording?.job_id ?? '', state ?? ''),
    queryFn: ({ signal }) => getTexts(recording!.job_id, signal),
    enabled: recording?.status === 'completed',
    // The transcript stays while the summary is fetched.
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
}
