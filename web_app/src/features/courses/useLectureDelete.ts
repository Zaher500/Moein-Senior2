import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { useToast } from '../../shared/ui/Toast';
import { pendingDeletes, type DeleteCallbacks, type PendingDelete } from './pendingDeletes';
import { removeLectureFromCaches } from './queries';

/** How long "Undo" is offered: the toast's lifetime (paused while hovered or focused). */
export const UNDO_WINDOW_MS = 6_000;

/**
 * Delete with undo, no confirmation. The lecture disappears at once; its toast offers Undo.
 * When the toast closes by itself, by its X or by being pushed out, the DELETE is sent.
 * A failure brings the lecture back with an error toast that can retry (no second undo).
 */
export function useLectureDelete() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();

  return useCallback(
    (lecture: PendingDelete) => {
      // The toast and the query client belong to the app, so these still work after leaving the page.
      const callbacks: DeleteCallbacks = {
        onDone: (item) => removeLectureFromCaches(queryClient, item.courseId, item.lectureId),
        onFailed: (item, error) => {
          toast.show({
            tone: 'error',
            message: t('lectures.delete.failed', { name: item.lectureName, reason: errorText(describeError(error)) }),
            action: {
              label: t('common.retry'),
              onClick: () => {
                pendingDeletes.hide(item);
                pendingDeletes.send(item.lectureId, callbacks);
              },
            },
          });
        },
      };

      let toastId = 0;
      pendingDeletes.hide(lecture, () => toast.dismiss(toastId, 'cleared'));
      toastId = toast.show({
        message: t('lectures.delete.done', { name: lecture.lectureName }),
        durationMs: UNDO_WINDOW_MS,
        action: {
          label: t('lectures.delete.undo'),
          onClick: () => {
            pendingDeletes.undo(lecture.lectureId);
            // Back to the row that came back (if the page is still open).
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-lecture-link="${lecture.lectureId}"]`)?.focus());
          },
        },
        onClose: (reason) => {
          if (reason === 'expired' || reason === 'dismissed' || reason === 'replaced') pendingDeletes.send(lecture.lectureId, callbacks);
        },
      });
    },
    [errorText, queryClient, t, toast],
  );
}
