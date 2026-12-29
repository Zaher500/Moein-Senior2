import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../shared/ui/Toast';
import type { TaskStatus } from './api';
import { markTask } from './taskMarks';

interface Choice {
  planId: string;
  taskId: string;
  status: TaskStatus;
}
// One message for all tasks that could not be saved, not one on top of the other. It outlives the page.
let notSaved: Choice[] = [];
let message: number | null = null;

export type MarkTask = (planId: string, taskId: string, status: TaskStatus) => void;

/** Marks a task, and says so when it could not be saved. */
export function useMarkTask(): MarkTask {
  const client = useQueryClient();
  const toast = useToast();
  const { t } = useTranslation();
  return useCallback(
    (planId, taskId, status) => {
      const save = async (choice: Choice) => {
        const saved = await markTask(client, choice.planId, choice.taskId, choice.status);
        const others = notSaved.filter((other) => other.taskId !== choice.taskId);
        if (saved && others.length === notSaved.length) return; // nothing was said about it
        notSaved = saved ? others : [...others, choice];
        if (!notSaved.length) {
          if (message !== null) toast.dismiss(message, 'cleared');
          return;
        }
        const text = { message: t('studyPlans.task.notSaved', { count: notSaved.length }), durationMs: undefined };
        if (message !== null && toast.update(message, text)) return;
        const id = toast.show({
          ...text,
          tone: 'error',
          action: {
            label: t('common.retry'),
            onClick: () => {
              const again = notSaved;
              notSaved = [];
              for (const failed of again) void save(failed);
            },
          },
          onClose: (reason) => {
            if (message !== id) return;
            message = null;
            if (reason !== 'action') notSaved = [];
          },
        });
        message = id;
      };
      void save({ planId, taskId, status });
    },
    [client, toast, t],
  );
}
