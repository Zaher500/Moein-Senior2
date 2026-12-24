import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../shared/ui/Toast';
import { pendingDeletes } from './pendingDeletes';
import { removeLectureFromCaches } from './queries';

/**
 * "Upload again" for a failed lecture (course page and lecture page): call it once the server has
 * saved the new file, never before. It deletes the old lecture at once (no undo: the new one
 * replaces it). If that delete fails, both stay and a short toast says so.
 */
export function useReplaceLecture() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  return useCallback(
    (old: { courseId: string; lectureId: string; name: string }) => {
      pendingDeletes.hide(old);
      pendingDeletes.send(old.lectureId, {
        onDone: () => removeLectureFromCaches(queryClient, old.courseId, old.lectureId),
        onFailed: () => toast.show({ tone: 'error', message: t('lectures.replace.failed', { name: old.name }) }),
      });
    },
    [queryClient, t, toast],
  );
}
