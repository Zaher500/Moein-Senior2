import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import type { CourseLecture, LectureStatus } from './api';

/**
 * What a lecture row or page shows. STUCK: still PROCESSING after 10 min ("Delayed"; checked
 * automatically until 30 min). CHECK_FAILED: the last status checks failed (the lecture itself may
 * be fine).
 */
export type RowStatus = LectureStatus | 'STUCK' | 'CHECK_FAILED';

// Each status has its own words and icon, so colour is never the only signal. Ready is the
// usual state, so it is quiet: no filled background (a filled green read like the "Open" button),
// and no padding either, so its icon lines up with the text above and beside it.
const chip = {
  PROCESSING: { className: 'px-2.5 bg-primary-container text-on-primary-container', icon: 'spinner', key: 'lectures.status.processing' },
  READY: { className: 'text-on-surface-variant', iconColor: 'text-success', icon: 'checkCircle', key: 'lectures.status.ready' },
  FAILED: { className: 'px-2.5 bg-error-container text-on-error-container', icon: 'error', key: 'lectures.status.failed' },
  STUCK: { className: 'px-2.5 bg-warning-container text-on-warning-container', icon: 'warning', key: 'lectures.status.stuck' },
  CHECK_FAILED: { className: 'px-2.5 bg-surface-container text-on-surface', icon: 'warning', key: 'lectures.status.checkFailed' },
  PENDING: { className: 'px-2.5 bg-surface-container text-on-surface-variant', icon: 'info', key: 'lectures.status.pending' },
} as const satisfies Record<RowStatus, { className: string; iconColor?: string; icon: IconName | 'spinner'; key: string }>;

/** The status to show, from the lecture and what the poller found (useLecturePolling). */
export function rowStatusOf(
  lecture: CourseLecture,
  polling: { isStuck: (l: CourseLecture) => boolean; checkFailed: (l: CourseLecture) => boolean },
): RowStatus {
  if (polling.checkFailed(lecture)) return 'CHECK_FAILED';
  if (polling.isStuck(lecture)) return 'STUCK';
  return lecture.summary_status;
}

/** "Check again" is offered for these: late, or automatic checks have stopped. */
export const canCheckAgain = (status: RowStatus) => status === 'STUCK' || status === 'CHECK_FAILED';

/** "Upload again" next to "Check again": the summary is late (a failed lecture has it as its main action). */
export const canReplaceLate = (status: RowStatus) => status === 'STUCK';

/** The hint shown under the lecture name, for the states that need one. */
export function statusHintKey(status: RowStatus): 'lectures.hint.failed' | 'lectures.hint.slow' | null {
  if (status === 'FAILED') return 'lectures.hint.failed';
  if (status === 'STUCK') return 'lectures.hint.slow';
  return null;
}

export function LectureStatusChip({ status }: { status: RowStatus }) {
  const { t } = useTranslation();
  const style: { className: string; iconColor?: string; icon: IconName | 'spinner'; key: (typeof chip)[RowStatus]['key'] } = chip[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-sm py-1 text-label-md', style.className)}>
      {style.icon === 'spinner' ? <Spinner /> : <Icon name={style.icon} size={16} className={style.iconColor} />}
      {t(style.key)}
    </span>
  );
}
