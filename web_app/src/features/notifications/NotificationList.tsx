import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { Button } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import type { NotificationKind, NotificationLine } from './kinds';
import { readHere } from './readHere';

const LOOK: Record<NotificationKind, { icon: IconName; to: string; failed?: true }> = {
  summaryReady: { icon: 'description', to: '/courses' },
  summaryFailed: { icon: 'error', to: '/courses', failed: true },
  transcriptReady: { icon: 'graphicEq', to: '/transcription' },
  transcriptFailed: { icon: 'error', to: '/transcription', failed: true },
};

interface NotificationListProps {
  /** Undefined: not known yet. */
  lines: NotificationLine[] | undefined;
  unread: string[];
  failed: boolean;
  checking: boolean;
  onRetry: () => void;
  /** A line was pressed: its page opens. */
  onLeave: () => void;
  /** The sheet on phones has a title of its own. */
  titleId?: string;
}

/** What the bell opens. */
export function NotificationList({ lines, unread, failed, checking, onRetry, onLeave, titleId }: NotificationListProps) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const markAll = unread.length > 0 && (
    <button
      type="button"
      onClick={() => {
        // This button goes: the focus stays in the panel.
        list.current?.focus();
        readHere.mark(unread);
      }}
      className="rounded-sm px-2 py-1 text-label-md text-primary hover:bg-surface-container-low"
    >
      {t('notifications.markAll')}
    </button>
  );
  return (
    <>
      {(titleId || markAll) && (
        <div className={cn('flex min-h-9 items-center justify-between gap-3', titleId && 'px-3')}>
          {titleId && (
            <h2 id={titleId} className="text-label-lg text-on-surface">
              {t('notifications.title')}
            </h2>
          )}
          <span className={titleId ? '-me-2' : '-ms-2'}>{markAll}</span>
        </div>
      )}
      {lines?.length ? (
        <ul ref={list} tabIndex={-1} aria-label={t('notifications.title')} className={cn('flex flex-col gap-0.5 outline-none', !titleId && '-mx-3')}>
          {lines.map((line) => (
            <Line key={line.key} line={line} onLeave={onLeave} />
          ))}
        </ul>
      ) : (
        <div className="flex min-h-24 flex-col items-center justify-center gap-3 px-3 py-4 text-center text-body-md text-on-surface-variant">
          {lines ? (
            <p>{t('notifications.empty')}</p>
          ) : failed ? (
            <>
              <p role="alert">{t('notifications.error')}</p>
              <Button variant="secondary" size="sm" loading={checking} onClick={onRetry} className="min-h-11">
                {t('notifications.retry')}
              </Button>
            </>
          ) : (
            <Spinner label={t('common.loading')} />
          )}
        </div>
      )}
    </>
  );
}

function Line({ line: { kind, unread, ids }, onLeave }: { line: NotificationLine; onLeave: () => void }) {
  const { t } = useTranslation();
  const { icon, to, failed } = LOOK[kind];
  const colours = 'transition-colors duration-(--motion-enter)';
  return (
    <li>
      <Link
        to={to}
        onClick={() => {
          readHere.mark(ids);
          onLeave();
        }}
        className="flex min-h-12 items-center gap-3 rounded-sm px-3 py-2 hover:bg-surface-container-low"
      >
        <Icon name={icon} className={cn(colours, !unread ? 'text-on-surface-variant' : failed ? 'text-error' : 'text-primary')} />
        <span className={cn('min-w-0 flex-1 text-body-md', colours, unread ? 'text-on-surface' : 'text-on-surface-variant')}>{t(`notifications.${kind}`, { count: ids.length })}</span>
        {unread && <span className="sr-only">{t('notifications.unread')}</span>}
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full bg-primary transition-[opacity,scale] duration-(--motion-enter)', !unread && 'scale-0 opacity-0')} />
      </Link>
    </li>
  );
}
