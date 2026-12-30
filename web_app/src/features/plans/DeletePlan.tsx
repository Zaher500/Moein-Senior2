import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUndoDelete } from '../../shared/undo/useUndoDelete';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { Menu } from '../../shared/ui/Menu';
import { forgetPlan, planDeletes, type PendingPlanDelete } from './planDeletes';

/** The "⋯" menu of a plan. Its delete asks first, then offers Undo for 10 s (useUndoDelete). `onStarted`: the plan is hidden. */
export function PlanMenu({ planId, name, className, onReplan, onStarted }: PendingPlanDelete & { className?: string; onReplan?: () => void; onStarted: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const queryClient = useQueryClient();
  const start = useUndoDelete(planDeletes);
  const confirm = () => {
    setAsking(false);
    start(
      { planId, name },
      {
        texts: { pending: t('studyPlans.delete.pending', { name }), done: t('studyPlans.delete.done', { name }), failed: t('studyPlans.delete.failed', { name }) },
        onDone: () => forgetPlan(queryClient, planId),
        onUndone: () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-plan-link="${planId}"]`)?.focus()),
      },
    );
    onStarted();
  };
  return (
    <>
      <Menu
        label={t('common.optionsFor', { name })}
        className={className}
        items={[
          ...(onReplan ? [{ label: t('studyPlans.replan.action'), icon: 'calendarToday' as const, onSelect: onReplan }] : []),
          { label: t('studyPlans.delete.action'), icon: 'delete', onSelect: () => setAsking(true), danger: true },
        ]}
      />
      {asking && (
        <ConfirmDialog title={t('studyPlans.delete.title', { name })} confirmLabel={t('common.delete')} onConfirm={confirm} onClose={() => setAsking(false)}>
          <p>{t('studyPlans.delete.body')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** The page of a plan that is waiting for its delete: only that, with Undo. */
export function DeletingPlan({ plan: { planId, name } }: { plan: PendingPlanDelete }) {
  const { t } = useTranslation();
  const undoable = planDeletes.isUndoable(planId);
  return (
    <Banner
      tone="warning"
      action={
        undoable && (
          <Button variant="secondary" size="sm" icon="undo" onClick={() => planDeletes.undo(planId)}>
            {t('lectures.delete.undo')}
          </Button>
        )
      }
    >
      <p className="font-medium [overflow-wrap:anywhere]">{t('studyPlans.delete.pending', { name })}</p>
      <p>{t(undoable ? 'lecture.deleting.undoable' : 'lecture.deleting.tooLate')}</p>
    </Banner>
  );
}
