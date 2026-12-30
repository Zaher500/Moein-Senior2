import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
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

/** The last word about a plan that is gone or changed: two marks do not say it twice. */
let word: number | null = null;

/** Says that a plan is gone or changed. `ownPage`: on the page of the plan, which says itself that it is gone as long as it is open. */
export function useSayLost(ownPage: boolean) {
  const toast = useToast();
  const { t } = useTranslation();
  const here = useRef(false);
  useEffect(() => {
    here.current = ownPage;
    return () => {
      here.current = false;
    };
  }, [ownPage]);
  return useCallback(
    (how: 'gone' | 'changed') => {
      if (how === 'gone' && here.current) return;
      const text = { message: t(`studyPlans.lost.${how}`), durationMs: undefined };
      if (word === null || !toast.update(word, text)) word = toast.show(text);
    },
    [toast, t],
  );
}

/** Marks a task, and says so when it could not be saved, or when the plan is not what is seen here any more. */
export function useMarkTask(ownPage = false): MarkTask {
  const client = useQueryClient();
  const toast = useToast();
  const sayLost = useSayLost(ownPage);
  const { t } = useTranslation();
  return useCallback(
    (planId, taskId, status) => {
      const save = async (choice: Choice) => {
        const outcome = await markTask(client, choice.planId, choice.taskId, choice.status);
        if (outcome === 'gone' || outcome === 'changed') sayLost(outcome);
        // Of a plan that is gone, no task can be tried again.
        const others = notSaved.filter((other) => (outcome === 'gone' ? other.planId !== choice.planId : other.taskId !== choice.taskId));
        if (outcome !== 'failed' && others.length === notSaved.length) return; // no "could not be saved" was said about it
        notSaved = outcome === 'failed' ? [...others, choice] : others;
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
    [client, toast, sayLost, t],
  );
}
