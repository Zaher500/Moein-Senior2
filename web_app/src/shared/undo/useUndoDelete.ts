import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast, type ToastCloseReason, type ToastOptions } from '../ui/Toast';
import { DELETING_AT_LEAST_MS, type DeleteCallbacks, type DeleteQueue } from './deleteQueue';

/** How long "Undo" is offered. Hovering or focusing the toast pauses it. */
export const UNDO_WINDOW_MS = 10_000;

export interface UndoDeleteOptions<T> {
  texts: { pending: string; done: string; failed: string };
  /** The server confirmed: update the caches (the item is still hidden). */
  onDone: (item: T) => void;
  /** "Undo" was chosen in the toast and the item is shown again. */
  onUndone?: () => void;
}

/**
 * Starts a delete after the student confirmed it (ConfirmDeleteDialog). One toast follows the real
 * state, and nothing says "deleted" before the server confirms it:
 *
 *   "Deleting “X”…" + Undo + countdown (10 s)   it is hidden, nothing sent yet
 *   "Deleting “X”…" + spinner                     the DELETE is on its way (for 0.7 s at least, to be read)
 *   "“X” deleted"                                  the server confirmed (2xx, or 404: already gone)
 *   "We couldn't delete “X”…" + Retry             it failed; it is shown again
 *
 * Its X skips the rest of the wait: the DELETE goes now, and the toast goes on to say how it ends. A newer
 * toast that pushes it out does the same; its success is then not shown, and a failure opens a new toast.
 */
export function useUndoDelete<T>(queue: DeleteQueue<T>) {
  const { t } = useTranslation();
  const toast = useToast();

  return useCallback(
    (item: T, { texts, onDone, onUndone }: UndoDeleteOptions<T>) => {
      const key = queue.keyOf(item);
      let toastId = 0;
      let toastOpen = false;
      const onClose = (reason: ToastCloseReason) => {
        toastOpen = false;
        // While waiting: "delete now" (send() does nothing in any other state).
        if (reason === 'replaced') queue.send(key, callbacks);
      };
      const open = (options: ToastOptions) => {
        toastOpen = true;
        toastId = toast.show({ ...options, onClose });
      };
      // Updates our toast if it is still on screen.
      const change = (options: Partial<ToastOptions>) => toastOpen && toast.update(toastId, options);

      const sending: Partial<ToastOptions> = {
        message: texts.pending,
        tone: 'info',
        busy: true,
        closable: false,
        countdown: false,
        action: undefined,
        onExpire: undefined,
        durationMs: null,
      };
      let sentAt = 0;
      const showSending = () => {
        sentAt = Date.now();
        change(sending);
      };
      const retry = () => {
        queue.hide(item, () => toast.dismiss(toastId, 'cleared'));
        showSending();
        queue.send(key, callbacks);
      };

      // The toast belongs to the app, so this still works after leaving the page.
      const callbacks: DeleteCallbacks<T> = {
        onDone: (done) => {
          onDone(done);
          const early = sentAt + DELETING_AT_LEAST_MS - Date.now();
          setTimeout(() => change({ message: texts.done, tone: 'success', busy: false, closable: true, durationMs: 5000 }), Math.max(0, early));
        },
        onFailed: () => {
          const failed: ToastOptions = {
            message: texts.failed,
            tone: 'error',
            busy: false,
            closable: true,
            durationMs: 8000,
            action: { label: t('common.retry'), keepOpen: true, onClick: retry },
          };
          if (!change(failed)) open(failed);
        },
      };

      queue.hide(item, () => toast.dismiss(toastId, 'cleared'));
      open({
        message: texts.pending,
        tone: 'info',
        durationMs: UNDO_WINDOW_MS,
        countdown: true,
        action: {
          label: t('lectures.delete.undo'),
          icon: 'undo',
          onClick: () => {
            queue.undo(key);
            onUndone?.();
          },
        },
        // The undo window is over, or X: the same toast now follows the DELETE.
        onExpire: () => {
          showSending();
          queue.send(key, callbacks);
        },
      });
    },
    [queue, t, toast],
  );
}
