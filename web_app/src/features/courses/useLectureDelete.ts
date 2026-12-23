import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast, type ToastCloseReason, type ToastOptions } from '../../shared/ui/Toast';
import { pendingDeletes, type DeleteCallbacks, type PendingDelete } from './pendingDeletes';
import { removeLectureFromCaches } from './queries';

/** How long "Undo" is offered. Hovering or focusing the toast pauses it. */
export const UNDO_WINDOW_MS = 10_000;

/**
 * Starts a lecture delete after the student confirmed it (ConfirmDeleteDialog). One toast follows
 * the real state, and nothing says "deleted" before the server confirms it:
 *
 *   "Deleting “X”…" + Undo + countdown (10 s)   the lecture is hidden, nothing sent yet
 *   "Deleting “X”…" + spinner                     the DELETE is on its way
 *   "“X” deleted"                                  the server confirmed (200, or 404: already gone)
 *   "We couldn't delete “X”…" + Retry             it failed; the lecture is shown again
 *
 * Closing the toast with its X (or a newer toast pushing it out) skips the rest of the wait: the
 * DELETE goes now. Its success is then not shown again; a failure opens a new toast.
 */
export function useLectureDelete() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  return useCallback(
    (lecture: PendingDelete) => {
      const name = lecture.lectureName;
      let toastId = 0;
      let toastOpen = false;
      const onClose = (reason: ToastCloseReason) => {
        toastOpen = false;
        // While waiting: closing it means "delete now" (send() does nothing in any other state).
        if (reason === 'dismissed' || reason === 'replaced') pendingDeletes.send(lecture.lectureId, callbacks);
      };
      const open = (options: ToastOptions) => {
        toastOpen = true;
        toastId = toast.show({ ...options, onClose });
      };
      // Updates our toast if it is still on screen.
      const change = (options: Partial<ToastOptions>) => toastOpen && toast.update(toastId, options);

      const sending: Partial<ToastOptions> = {
        message: t('lectures.delete.pending', { name }),
        tone: 'info',
        busy: true,
        countdown: false,
        action: undefined,
        onExpire: undefined,
        durationMs: null,
      };
      const retry = () => {
        pendingDeletes.hide(lecture, () => toast.dismiss(toastId, 'cleared'));
        change(sending);
        pendingDeletes.send(lecture.lectureId, callbacks);
      };

      // The toast and the query client belong to the app, so these still work after leaving the page.
      const callbacks: DeleteCallbacks = {
        onDone: (item) => {
          removeLectureFromCaches(queryClient, item.courseId, item.lectureId);
          change({ message: t('lectures.delete.done', { name }), tone: 'success', busy: false, durationMs: 5000 });
        },
        onFailed: () => {
          const failed: ToastOptions = {
            message: t('lectures.delete.failed', { name }),
            tone: 'error',
            busy: false,
            durationMs: 8000,
            action: { label: t('common.retry'), keepOpen: true, onClick: retry },
          };
          if (!change(failed)) open(failed);
        },
      };

      pendingDeletes.hide(lecture, () => toast.dismiss(toastId, 'cleared'));
      open({
        message: t('lectures.delete.pending', { name }),
        tone: 'info',
        durationMs: UNDO_WINDOW_MS,
        countdown: true,
        action: {
          label: t('lectures.delete.undo'),
          icon: 'undo',
          onClick: () => {
            pendingDeletes.undo(lecture.lectureId);
            // Back to the row that came back (if the page is still open).
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-lecture-link="${lecture.lectureId}"]`)?.focus());
          },
        },
        // The undo window is over: the same toast now follows the DELETE.
        onExpire: () => {
          change(sending);
          pendingDeletes.send(lecture.lectureId, callbacks);
        },
      });
    },
    [queryClient, t, toast],
  );
}
