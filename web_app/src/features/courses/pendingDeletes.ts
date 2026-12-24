import { subscribeSessionEnded } from '../auth/session';
import { createDeleteQueue, type DeleteCallbacks as Callbacks } from '../../shared/undo/deleteQueue';
import { deleteCourse, deleteLecture } from './api';

// Deletes with undo, of a lecture or of a whole course (shared/undo/deleteQueue.ts).
//
// A course's own lecture deletes keep their undo while the course waits. When the course's DELETE
// is sent they are cancelled (their lectures go with the course); undoing the course first leaves
// them as they were.

export interface PendingDelete {
  courseId: string;
  /** The lecture; none when the whole course is deleted. */
  lectureId?: string;
  /** The lecture's name, or the course's. */
  name: string;
}

export type DeleteCallbacks = Callbacks<PendingDelete>;

/** The key of a pending delete: the lecture's id, or the course's (ids are UUIDs, so they never clash). */
export const deleteKey = (item: PendingDelete) => item.lectureId ?? item.courseId;

export const pendingDeletes = createDeleteQueue<PendingDelete>({
  keyOf: deleteKey,
  send: (item) => (item.lectureId ? deleteLecture(item.courseId, item.lectureId) : deleteCourse(item.courseId)),
  onSessionEnded: subscribeSessionEnded,
  includes: (item, other) => !item.lectureId && !!other.lectureId && other.courseId === item.courseId,
});

/** Hidden lectures of one course, for counts. */
export function countHidden(hidden: ReadonlyMap<string, PendingDelete>, courseId: string): number {
  let count = 0;
  for (const item of hidden.values()) if (item.lectureId && item.courseId === courseId) count += 1;
  return count;
}
