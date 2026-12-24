import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useUndoDelete } from '../../shared/undo/useUndoDelete';
import { deleteKey, pendingDeletes, type PendingDelete } from './pendingDeletes';
import { removeCourseFromCaches, removeLectureFromCaches } from './queries';

const lectureTexts = { pending: 'lectures.delete.pending', done: 'lectures.delete.done', failed: 'lectures.delete.failed' } as const;
const courseTexts = { pending: 'courses.delete.pending', done: 'courses.delete.done', failed: 'courses.delete.failed' } as const;

/** Starts a lecture or course delete after the student confirmed it, with the undo toast (useUndoDelete). */
export function useUndoableDelete() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const start = useUndoDelete(pendingDeletes);

  return useCallback(
    (item: PendingDelete) => {
      const { name } = item;
      const texts = item.lectureId ? lectureTexts : courseTexts;
      start(item, {
        texts: { pending: t(texts.pending, { name }), done: t(texts.done, { name }), failed: t(texts.failed, { name }) },
        onDone: (done) => {
          if (done.lectureId) removeLectureFromCaches(queryClient, done.courseId, done.lectureId);
          else removeCourseFromCaches(queryClient, done.courseId);
        },
        onUndone: () => {
          // Back to the row or card that came back (if its page is open).
          const link = item.lectureId ? 'data-lecture-link' : 'data-course-link';
          requestAnimationFrame(() => document.querySelector<HTMLElement>(`[${link}="${deleteKey(item)}"]`)?.focus());
        },
      });
    },
    [queryClient, start, t],
  );
}
