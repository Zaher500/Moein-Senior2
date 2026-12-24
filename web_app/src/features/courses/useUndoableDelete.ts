import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast, type ToastCloseReason, type ToastOptions } from '../../shared/ui/Toast';
import { deleteKey, pendingDeletes, type DeleteCallbacks, type PendingDelete } from './pendingDeletes';
import { removeCourseFromCaches, removeLectureFromCaches } from './queries';

/** How long "Undo" is offered. Hovering or focusing the toast pauses it. */
export const UNDO_WINDOW_MS = 10_000;

const lectureTexts = { pending: 'lectures.delete.pending', done: 'lectures.delete.done', failed: 'lectures.delete.failed' } as const;
const courseTexts = { pending: 'courses.delete.pending', done: 'courses.delete.done', failed: 'courses.delete.failed' } as const;

/**
 * Starts a lecture or course delete after the student confirmed it (ConfirmDeleteDialog). One toast
 * follows the real state, and nothing says "deleted" before the server confirms it:
 *
 *   "Deleting “X”…" + Undo + countdown (10 s)   it is hidden, nothing sent yet
 *   "Deleting “X”…" + spinner                     the DELETE is on its way
 *   "“X” deleted"                                  the server confirmed (200, or 404: already gone)
 *   "We couldn't delete “X”…" + Retry             it failed; it is shown again
 *
 * Closing the toast with its X (or a newer toast pushing it out) skips the rest of the wait: the
 * DELETE goes now. Its success is then not shown again; a failure opens a new toast.
 */
export function useUndoableDelete() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  return useCallback(
    (item: PendingDelete) => {
      const { name } = item;
      const key = deleteKey(item);
      const texts = item.lectureId ? lectureTexts : courseTexts;
      let toastId = 0;
      let toastOpen = false;
      const onClose = (reason: ToastCloseReason) => {
        toastOpen = false;
        // While waiting: closing it means "delete now" (send() does nothing in any other state).
        if (reason === 'dismissed' || reason === 'replaced') pendingDeletes.send(key, callbacks);
      };
      const open = (options: ToastOptions) => {
        toastOpen = true;
        toastId = toast.show({ ...options, onClose });
      };
      // Updates our toast if it is still on screen.
      const change = (options: Partial<ToastOptions>) => toastOpen && toast.update(toastId, options);

      const sending: Partial<ToastOptions> = {
        message: t(texts.pending, { name }),
        tone: 'info',
        busy: true,
        countdown: false,
        action: undefined,
        onExpire: undefined,
        durationMs: null,
      };
      const retry = () => {
        pendingDeletes.hide(item, () => toast.dismiss(toastId, 'cleared'));
        change(sending);
        pendingDeletes.send(key, callbacks);
      };

      // The toast and the query client belong to the app, so these still work after leaving the page.
      const callbacks: DeleteCallbacks = {
        onDone: (done) => {
          if (done.lectureId) removeLectureFromCaches(queryClient, done.courseId, done.lectureId);
          else removeCourseFromCaches(queryClient, done.courseId);
          change({ message: t(texts.done, { name }), tone: 'success', busy: false, durationMs: 5000 });
        },
        onFailed: () => {
          const failed: ToastOptions = {
            message: t(texts.failed, { name }),
            tone: 'error',
            busy: false,
            durationMs: 8000,
            action: { label: t('common.retry'), keepOpen: true, onClick: retry },
          };
          if (!change(failed)) open(failed);
        },
      };

      pendingDeletes.hide(item, () => toast.dismiss(toastId, 'cleared'));
      open({
        message: t(texts.pending, { name }),
        tone: 'info',
        durationMs: UNDO_WINDOW_MS,
        countdown: true,
        action: {
          label: t('lectures.delete.undo'),
          icon: 'undo',
          onClick: () => {
            pendingDeletes.undo(key);
            // Back to the row or card that came back (if its page is open).
            const link = item.lectureId ? 'data-lecture-link' : 'data-course-link';
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[${link}="${key}"]`)?.focus());
          },
        },
        // The undo window is over: the same toast now follows the DELETE.
        onExpire: () => {
          change(sending);
          pendingDeletes.send(key, callbacks);
        },
      });
    },
    [queryClient, t, toast],
  );
}
