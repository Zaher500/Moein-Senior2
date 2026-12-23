import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import type { CourseLecture } from './api';
import { canCheckAgain, LectureStatusChip, statusHintKey, type RowStatus } from './LectureStatusChip';

export type { RowStatus } from './LectureStatusChip';

interface LectureRowProps {
  courseId: string;
  lecture: CourseLecture;
  status: RowStatus;
  dateText: string;
  onCheckAgain: () => void;
  onRename: () => void;
  onDelete: () => void;
  className?: string;
}

/**
 * One lecture. Narrow screens (and up to xl): name, date and hint; then the status; then the
 * actions, each on its own line, the same for every status. From xl: one row.
 * The name and "Open" both open the lecture, whatever its status.
 */
export function LectureRow({ courseId, lecture, status, dateText, onCheckAgain, onRename, onDelete, className }: LectureRowProps) {
  const { t } = useTranslation();
  const name = lecture.lecture_name;
  const url = `/courses/${courseId}/lectures/${lecture.lecture_id}`;
  const hint = statusHintKey(status);

  return (
    <li className={cn('flex flex-col gap-3 px-4 py-4 sm:px-6 xl:flex-row xl:items-center xl:gap-4', className)}>
      <div className="min-w-0 flex-1">
        <Link
          to={url}
          data-lecture-link={lecture.lecture_id}
          className="rounded-sm text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] hover:text-primary hover:underline"
        >
          {name}
        </Link>
        <p className="mt-0.5 text-body-sm text-on-surface-variant">{t('lectures.uploadedOn', { date: dateText })}</p>
        {hint && <p className="mt-1 text-body-sm text-on-surface-variant">{t(hint)}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LectureStatusChip status={status} />
        {canCheckAgain(status) && (
          <Button variant="ghost" size="sm" icon="refresh" onClick={onCheckAgain} aria-label={t('lectures.checkAgainLabel', { name })}>
            {t('lectures.checkAgain')}
          </Button>
        )}
      </div>

      <div className="-ms-3 flex flex-wrap gap-1 xl:ms-0">
        <Link to={url} aria-label={t('lectures.openLabel', { name })} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
          <Icon name="arrowForward" size={18} />
          {t('lectures.open')}
        </Link>
        <Button variant="ghost" size="sm" icon="edit" onClick={onRename} aria-label={t('lectures.renameLabel', { name })}>
          {t('lectures.rename.action')}
        </Button>
        <Button variant="ghost" size="sm" icon="delete" onClick={onDelete} aria-label={t('lectures.deleteLabel', { name })}>
          {t('courses.card.delete')}
        </Button>
      </div>
    </li>
  );
}
