import { memo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Icon } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import { Spinner } from '../../shared/ui/Spinner';
import type { PlanTask } from './api';
import { Facts } from './PlanFrame';
import type { Part } from './planProgress';
import { usePlanText } from './planText';
import { useSaving } from './taskMarks';
import type { MarkTask } from './useMarkTask';

interface TaskRowProps {
  planId: string;
  task: PlanTask;
  part?: Part;
  /** Null: deleted. Undefined: a review, or not known. */
  lecture?: string | null;
  /** A day that has not come yet: it cannot have been missed. */
  ahead: boolean;
  /** The same function every time: a row is drawn again only when something in it changes. */
  onMark: MarkTask;
  /** Undefined: it cannot be moved. The same function every time too. */
  onReplan?: () => void;
}

/** One task: the circle marks it as done, and again as not done. "Missed" is in the menu. */
export const TaskRow = memo(function TaskRow({ planId, task, part, lecture, ahead, onMark, onReplan }: TaskRowProps) {
  const { t } = useTranslation();
  const text = usePlanText();
  const saving = useSaving(task.task_id);
  const circle = useRef<HTMLButtonElement>(null);
  // The check grows only for a mark made here: not for one that was there, or came back when its undo failed.
  const [touched, setTouched] = useState(false);
  const status = task.completion_status;
  const done = status === 'completed';
  const missed = status === 'missed';
  const title = text.taskTitle(task);
  const name = [title, task.course_name, part && t('studyPlans.task.part', { ...part })].filter(Boolean).join(t('studyPlans.comma'));

  const mark = (next: PlanTask['completion_status']) => {
    setTouched(next === 'completed');
    onMark(planId, task.task_id, next);
  };

  return (
    <li data-task={task.task_id} className="flex items-start gap-1 py-1.5 ps-1.5 pe-2 sm:ps-3.5 sm:pe-4">
      <button
        ref={circle}
        type="button"
        aria-pressed={done}
        aria-busy={!!saving || undefined}
        aria-label={t('studyPlans.task.done', { name })}
        // Pressed again while it is being saved: the other way round.
        onClick={() => mark((saving ?? status) === 'completed' ? 'pending' : 'completed')}
        className="group flex size-11 shrink-0 items-center justify-center rounded-full"
      >
        {saving ? (
          <Spinner className="size-6 text-primary" />
        ) : done ? (
          // The ring stays, and the mark grows inside it.
          <span className="size-6 rounded-full border-2 border-success">
            <span className={cn('-m-0.5 flex size-6 items-center justify-center rounded-full bg-success text-on-success', touched && 'check-grow')}>
              <Icon name="check" size={18} />
            </span>
          </span>
        ) : (
          <span className="size-6 rounded-full border-2 border-outline transition-colors duration-(--motion-state) group-hover:border-primary group-hover:bg-primary-container" />
        )}
      </button>
      <div className="min-w-0 flex-1 py-2">
        <p
          dir={dirOf(title)}
          className={cn(
            'text-body-lg font-medium transition-colors duration-(--motion-enter) [overflow-wrap:anywhere] text-align-match-parent',
            done ? 'text-on-surface-variant' : 'text-on-surface',
          )}
        >
          {title}
        </p>
        {lecture && (
          // Taller than it looks (after:): 44 px for a finger.
          <Link
            to={`/courses/${task.course_id}/lectures/${task.lecture_id}`}
            className="relative block w-fit max-w-full rounded-sm text-body-md text-primary underline decoration-outline underline-offset-4 [overflow-wrap:anywhere] after:absolute after:inset-x-0 after:-inset-y-3 hover:decoration-current"
          >
            <bdi>{lecture}</bdi>
          </Link>
        )}
        {lecture === null && <p className="text-body-md text-on-surface-variant">{t('studyPlans.task.deleted')}</p>}
        <Facts facts={[<bdi>{task.course_name}</bdi>, ...text.taskFacts(task, part), missed && !saving && <span className="font-medium text-error">{t('studyPlans.task.missed')}</span>]} />
      </div>
      {/* Its room stays, so the text is as wide with it as without. */}
      <div className="mt-1 size-9 shrink-0">
        {(missed || !ahead) && (
          <Menu
            label={t('common.optionsFor', { name })}
            items={[
              // For all the tasks that are left, as its text says.
              ...(onReplan ? [{ label: t('studyPlans.replan.offer'), icon: 'calendarToday' as const, onSelect: onReplan }] : []),
              missed
                ? {
                    label: t('studyPlans.task.unmarkMissed'),
                    icon: 'undo',
                    onSelect: () => {
                      mark('pending');
                      if (ahead) circle.current?.focus(); // this menu goes away
                    },
                  }
                : { label: t('studyPlans.task.markMissed'), icon: 'error', onSelect: () => mark('missed') },
            ]}
          />
        )}
      </div>
    </li>
  );
});
