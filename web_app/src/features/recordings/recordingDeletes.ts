import type { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../../shared/api/errors';
import { queryKeys } from '../../shared/api/queryClient';
import { createDeleteQueue } from '../../shared/undo/deleteQueue';
import { subscribeSessionEnded } from '../auth/session';
import { deleteRecording, type Recording } from './api';

export interface PendingRecordingDelete {
  jobId: string;
  name: string;
  /** The service is working on it (409). Set when the delete fails. */
  inUse?: boolean;
}

/** Deletes of recordings, with undo (shared/undo/deleteQueue.ts). */
export const recordingDeletes = createDeleteQueue<PendingRecordingDelete>({
  keyOf: ({ jobId }) => jobId,
  send: async (item) => {
    try {
      await deleteRecording(item.jobId);
    } catch (error) {
      item.inUse = isApiError(error) && error.status === 409;
      throw error;
    }
  },
  onSessionEnded: subscribeSessionEnded,
});

/** The server has deleted it. At once, so its row does not come back for a moment. */
export function forgetRecording(client: QueryClient, jobId: string) {
  client.removeQueries({ queryKey: queryKeys.recordings.one(jobId) });
  client.setQueryData<Recording[]>(queryKeys.recordings.list(), (list) => list?.filter((recording) => recording.job_id !== jobId));
  void client.invalidateQueries({ queryKey: queryKeys.recordings.list() });
}
