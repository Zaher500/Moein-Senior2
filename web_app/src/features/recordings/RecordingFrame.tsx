import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '../../shared/lib/cn';
import { useUndoDelete } from '../../shared/undo/useUndoDelete';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import { queryKeys } from '../../shared/api/queryClient';
import type { RecordingState } from './recording';
import { forgetRecording, recordingDeletes, type PendingRecordingDelete } from './recordingDeletes';

/** The same width as the other pages. */
export const PAGE_CLASS = 'mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6';
export const CARD_CLASS = 'rounded-md border border-outline-variant bg-surface';

/** Sent along to the list: open the upload. */
export const UPLOAD_AGAIN = { uploadAgain: true };

// Each state has its own words and, once it is finished, an icon: colour is never the only signal.
const LOOKS: Record<RecordingState, { className: string; icon?: IconName; iconColor?: string }> = {
  waiting: { className: 'text-on-surface-variant' },
  transcribing: { className: 'text-primary' },
  summarizing: { className: 'text-primary' },
  ready: { className: 'text-on-surface-variant', icon: 'checkCircle', iconColor: 'text-success' },
  noSummary: { className: 'text-on-surface-variant', icon: 'info' },
  failed: { className: 'text-error', icon: 'error' },
};

export function StateText({ state }: { state: RecordingState }) {
  const { t } = useTranslation();
  const { className, icon, iconColor } = LOOKS[state];
  return (
    <span key={state} data-state={state} className={cn('content-enter inline-flex items-center gap-1.5 text-label-md', className)}>
      {icon && <Icon name={icon} size={16} className={iconColor} />}
      {t(`recordings.state.${state}`)}
      {!icon && (
        <span aria-hidden="true" className="waiting-dots inline-flex gap-1">
          <i />
          <i />
          <i />
        </span>
      )}
    </span>
  );
}

export function Retry({ text, busy, onRetry }: { text: string; busy: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Banner
      tone="error"
      action={
        <Button variant="secondary" size="sm" icon="refresh" loading={busy} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {text}
    </Banner>
  );
}

/** The "⋯" menu of a recording. Its delete asks first, then offers Undo (useUndoDelete). `onStarted`: it is hidden. */
export function RecordingMenu({ jobId, name, className, onStarted }: Pick<PendingRecordingDelete, 'jobId' | 'name'> & { className?: string; onStarted: () => void }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const client = useQueryClient();
  const start = useUndoDelete(recordingDeletes);
  const confirm = () => {
    setAsking(false);
    const item: PendingRecordingDelete = { jobId, name };
    start(item, {
      texts: {
        pending: t('recordings.delete.pending', { name }),
        done: t('recordings.delete.done', { name }),
        /** Read when it has failed. */
        get failed() {
          if (item.inUse) void client.invalidateQueries({ queryKey: queryKeys.recordings.list() });
          return t(item.inUse ? 'recordings.delete.inUse' : 'recordings.delete.failed', { name });
        },
      },
      onDone: () => forgetRecording(client, jobId),
      onUndone: () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-recording-link="${jobId}"]`)?.focus()),
    });
    onStarted();
  };
  return (
    <>
      <Menu label={t('common.optionsFor', { name })} className={className} items={[{ label: t('common.delete'), icon: 'delete', onSelect: () => setAsking(true), danger: true }]} />
      {asking && <ConfirmDeleteDialog name={name} body={t('recordings.delete.body')} onConfirm={confirm} onClose={() => setAsking(false)} />}
    </>
  );
}
