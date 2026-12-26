import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import type { CourseLecture } from './api';
import { canCheckAgain, canReplaceLate, LectureStatusChip, statusHintKey, type RowStatus } from './LectureStatusChip';

export type { RowStatus } from './LectureStatusChip';

interface LectureRowProps {
  courseId: string;
  lecture: CourseLecture;
  status: RowStatus;
  dateText: string;
  onCheckAgain: () => void;
  onRename: () => void;
  onDelete: () => void;
  /** Failed or late lectures: upload a new file in its place. */
  onReplace: () => void;
  className?: string;
}

/** The one highlighted action of a row ("Open", or "Upload again" when processing failed). */
const mainAction = buttonClass({ variant: 'tonal', size: 'sm' });

/**
 * One lecture. Phones: name, date and hint; then the status and the actions on one line.
 * From md: one row. One highlighted action ("Open"; "Upload again" for a failed lecture), and a
 * "⋯" menu with Rename and Delete at every size. The name always opens the lecture.
 */
export function LectureRow({ courseId, lecture, status, dateText, onCheckAgain, onRename, onDelete, onReplace, className }: LectureRowProps) {
  const { t } = useTranslation();
  const name = lecture.lecture_name;
  const url = `/courses/${courseId}/lectures/${lecture.lecture_id}`;
  const hint = statusHintKey(status);
  const failed = status === 'FAILED';

  return (
    <li
      data-glide={lecture.lecture_id}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors duration-(--motion-state) last:rounded-b-md sm:px-6',
        failed ? 'bg-error-container/20' : 'bg-surface hover:bg-surface-container-low',
        className,
      )}
    >
      <div className="min-w-0 basis-full md:basis-0 md:grow">
        <Link
          to={url}
          data-lecture-link={lecture.lecture_id}
          className="rounded-sm text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] hover:text-primary hover:underline"
        >
          {name}
        </Link>
        <p className="mt-0.5 text-body-sm text-on-surface-variant">{t('lectures.uploadedOn', { date: dateText })}</p>
        {hint && <p className={cn('mt-1 text-body-sm', failed ? 'text-error' : 'text-on-surface-variant')}>{t(hint)}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LectureStatusChip status={status} />
        {canCheckAgain(status) && (
          <Button variant="ghost" size="sm" icon="refresh" onClick={onCheckAgain} aria-label={t('lectures.checkAgainLabel', { name })}>
            {t('lectures.checkAgain')}
          </Button>
        )}
        {canReplaceLate(status) && (
          <Button variant="ghost" size="sm" icon="upload" onClick={onReplace} aria-label={t('lectures.replace.label', { name })}>
            {t('lectures.replace.action')}
          </Button>
        )}
      </div>

      <div className="ms-auto flex items-center gap-1">
        {failed ? (
          <button type="button" onClick={onReplace} aria-label={t('lectures.replace.label', { name })} className={mainAction}>
            <Icon name="upload" size={18} />
            {t('lectures.replace.action')}
          </button>
        ) : (
          <Link to={url} aria-label={t('lectures.openLabel', { name })} className={mainAction}>
            {t('lectures.open')}
            <Icon name="arrowForward" size={18} />
          </Link>
        )}
        <Menu
          label={t('common.optionsFor', { name })}
          className="-me-2"
          items={[
            { label: t('lectures.rename.action'), icon: 'edit', onSelect: onRename },
            { label: t('courses.card.delete'), icon: 'delete', onSelect: onDelete, danger: true },
          ]}
        />
      </div>
    </li>
  );
}
