import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import type { RowStatus } from './LectureStatusChip';

type StepState = 'done' | 'current' | 'todo';

/** The statuses this shows: waiting for the summary, or ready after waiting on this visit. */
export type ProgressStatus = Extract<RowStatus, 'PROCESSING' | 'STUCK' | 'CHECK_FAILED' | 'READY'>;

interface SummaryProgressProps {
  status: ProgressStatus;
  /** Upload time (the lecture's created_at): "Preparing the summary" says how long ago. */
  uploadedAt: string;
  onCheckAgain: () => void;
  /** "Upload again" when the summary is late: the replacement flow (the old lecture goes only once the new file is saved). */
  onReplace: () => void;
}

/**
 * The summary's steps, from real states only: "File uploaded" (done once the lecture exists),
 * "Preparing the summary" (current while PROCESSING, with how long ago the file was uploaded) and
 * "Summary ready". No percentage and no invented step. "Taking longer" and "Couldn't check" sit in
 * the current step: late with "Check again" and "Upload again", couldn't check with "Check again".
 */
export function SummaryProgress({ status, uploadedAt, onCheckAgain, onReplace }: SummaryProgressProps) {
  const { t } = useTranslation();
  const ready = status === 'READY';
  const late = status === 'STUCK' || status === 'CHECK_FAILED';
  const since = useSince(uploadedAt, !ready);

  return (
    <ol aria-label={t('lecture.progress.label')} className="flex flex-col">
      <ProgressStep state="done" title={t('lecture.progress.uploaded')} />
      {/* Done, it reads as done: "Summary prepared". */}
      <ProgressStep state={ready ? 'done' : 'current'} late={late} title={t(ready ? 'lecture.progress.prepared' : 'lecture.progress.preparing')}>
        {!ready && <p className="text-body-md text-on-surface-variant">{since}</p>}
        {/* Late: the chip says "Delayed", the notice says what happened and what to do; its two
            actions under the text (side by side they would squeeze it on phones). */}
        {status === 'STUCK' && (
          <Banner tone="warning" className="mt-3">
            <p>{t('lectures.hint.slow')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon="refresh" onClick={onCheckAgain}>
                {t('lectures.checkAgain')}
              </Button>
              <Button variant="secondary" size="sm" icon="upload" onClick={onReplace}>
                {t('lectures.replace.action')}
              </Button>
            </div>
          </Banner>
        )}
        {status === 'CHECK_FAILED' && (
          <Banner
            tone="warning"
            className="mt-3"
            action={
              <Button variant="secondary" size="sm" icon="refresh" onClick={onCheckAgain}>
                {t('lectures.checkAgain')}
              </Button>
            }
          >
            <p>{t('lecture.summary.checkFailed')}</p>
          </Banner>
        )}
      </ProgressStep>
      <ProgressStep state={ready ? 'done' : 'todo'} title={t('lecture.progress.ready')} last />
    </ol>
  );
}

function ProgressStep({ state, title, late, last, children }: { state: StepState; title: string; late?: boolean; last?: boolean; children?: ReactNode }) {
  const { t } = useTranslation();
  // Only a step that turns done on screen pops in (not the steps already done when it appears).
  const [startedDone] = useState(state === 'done');
  return (
    <li aria-current={state === 'current' ? 'step' : undefined} className={cn('relative flex gap-3', !last && 'pb-6')}>
      {/* The line to the next step: filled once this step is done. */}
      {!last && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute start-[0.6875rem] top-7 bottom-1 w-0.5 rounded-full transition-colors duration-(--motion-state)',
            state === 'done' ? 'bg-primary' : 'bg-outline-variant',
          )}
        />
      )}
      <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center">
        {state === 'done' ? (
          <span className={cn('flex size-6 items-center justify-center rounded-full bg-primary text-on-primary', !startedDone && 'step-done')}>
            <Icon name="check" size={16} />
          </span>
        ) : state === 'current' ? (
          <span className={cn('flex size-6 items-center justify-center rounded-full border-2', late ? 'border-warning' : 'border-primary')}>
            {/* A calm pulse while it runs; still when the OS asks for less motion. */}
            <span className={cn('step-pulse size-2.5 rounded-full', late ? 'bg-warning' : 'bg-primary')} />
          </span>
        ) : (
          <span className="size-6 rounded-full border-2 border-outline-variant" />
        )}
      </span>
      <div className="min-w-0 flex-1 pt-px">
        <p className={cn('text-body-lg', state === 'todo' ? 'text-on-surface-variant' : 'font-medium text-on-surface')}>
          {title}
          <span className="sr-only"> ({t(`lecture.progress.state.${state}`)})</span>
        </p>
        {children}
      </div>
    </li>
  );
}

/** "2 minutes ago" for the upload time, updated every 30 s while `live`. */
function useSince(isoTime: string, live: boolean): string {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [live]);
  const minutes = Math.floor(Math.max(0, now - Date.parse(isoTime)) / 60_000);
  if (minutes < 1) return t('lecture.progress.since.now');
  if (minutes < 60) return t('lecture.progress.since.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('lecture.progress.since.hours', { count: hours });
  return t('lecture.progress.since.days', { count: Math.floor(hours / 24) });
}
