import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import { cn } from '../../shared/lib/cn';
import type { CourseLecture, LectureStatus } from './api';

/** STUCK: still PROCESSING after 30 min. CHECK_FAILED: the last status checks failed (the lecture may be fine). */
export type RowStatus = LectureStatus | 'STUCK' | 'CHECK_FAILED';

// Each status has its own words and icon, so colour is never the only signal.
const chip = {
  PROCESSING: { className: 'bg-primary-container text-on-primary-container', icon: 'spinner', key: 'lectures.status.processing' },
  READY: { className: 'bg-success-container text-on-success-container', icon: 'checkCircle', key: 'lectures.status.ready' },
  FAILED: { className: 'bg-error-container text-on-error-container', icon: 'error', key: 'lectures.status.failed' },
  STUCK: { className: 'bg-warning-container text-on-warning-container', icon: 'warning', key: 'lectures.status.stuck' },
  CHECK_FAILED: { className: 'bg-surface-container text-on-surface', icon: 'warning', key: 'lectures.status.checkFailed' },
  PENDING: { className: 'bg-surface-container text-on-surface-variant', icon: 'info', key: 'lectures.status.pending' },
} as const satisfies Record<RowStatus, { className: string; icon: IconName | 'spinner'; key: string }>;

interface LectureRowProps {
  courseId: string;
  lecture: CourseLecture;
  status: RowStatus;
  dateText: string;
  onCheckAgain: () => void;
  onRename: () => void;
  onDelete: () => void;
}

/** One lecture: name (opens it), upload date, status, and its actions. Stacks on narrow screens. */
export function LectureRow({ courseId, lecture, status, dateText, onCheckAgain, onRename, onDelete }: LectureRowProps) {
  const { t } = useTranslation();
  const style = chip[status];
  const name = lecture.lecture_name;

  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:px-6">
      <div className="min-w-0 flex-1">
        <Link
          to={`/courses/${courseId}/lectures/${lecture.lecture_id}`}
          data-lecture-link={lecture.lecture_id}
          className="rounded-sm text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] hover:text-primary hover:underline"
        >
          {name}
        </Link>
        <p className="mt-0.5 text-body-sm text-on-surface-variant">{t('lectures.uploadedOn', { date: dateText })}</p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={cn('inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-label-md', style.className)}>
          {style.icon === 'spinner' ? <Spinner /> : <Icon name={style.icon} size={16} />}
          {t(style.key)}
        </span>
        {(status === 'STUCK' || status === 'CHECK_FAILED') && (
          <Button variant="ghost" size="sm" icon="refresh" onClick={onCheckAgain} aria-label={t('lectures.checkAgainLabel', { name })}>
            {t('lectures.checkAgain')}
          </Button>
        )}
        <div className="-my-1 ms-auto flex gap-1 sm:ms-0">
          <Button variant="ghost" size="sm" icon="edit" onClick={onRename} aria-label={t('lectures.renameLabel', { name })}>
            {t('lectures.rename.action')}
          </Button>
          <Button variant="ghost" size="sm" icon="delete" onClick={onDelete} aria-label={t('lectures.deleteLabel', { name })}>
            {t('courses.card.delete')}
          </Button>
        </div>
      </div>
    </li>
  );
}
