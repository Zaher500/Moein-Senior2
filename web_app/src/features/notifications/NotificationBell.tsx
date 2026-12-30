import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../../shared/lib/motion';
import { useDismiss } from '../../shared/lib/useDismiss';
import { usePhone } from '../../shared/lib/usePhone';
import { Dialog } from '../../shared/ui/Dialog';
import { BellIcon } from './BellIcon';
import { NotificationList } from './NotificationList';
import { useNotifications } from './useNotifications';

/** The bell in the header with the number of unread notifications. It opens a panel like the account menu's, or a sheet on phones. */
export function NotificationBell() {
  const { t } = useTranslation();
  const phone = usePhone();
  const { unread, check, ...list } = useNotifications();
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const count = unread.length;

  const close = (returnFocus = false) => {
    const copy = createExitGhost(panel.current, panel.current?.getBoundingClientRect() ?? null);
    if (copy) {
      // Closed while still opening: the copy is a little smaller than its lines, and would get a scrollbar.
      if (panel.current!.scrollHeight <= panel.current!.clientHeight) copy.style.overflow = 'hidden';
      animateGhostOut(copy, copy, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.98)' }]);
    }
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };
  useDismiss(root, open && !phone, close);

  const content = <NotificationList {...list} unread={unread} onRetry={check} onLeave={() => close()} titleId={phone ? undefined : `${id}title`} />;
  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={count ? t('notifications.unreadCount', { count }) : t('notifications.title')}
        aria-expanded={open}
        aria-controls={open && !phone ? id : undefined}
        onClick={() => {
          if (open) return close();
          setOpen(true);
          check();
        }}
        className={cn('relative flex size-10 items-center justify-center rounded-md text-on-surface transition-colors duration-(--motion-state) hover:bg-surface-container-low', open && 'bg-surface-container-low')}
      >
        <BellIcon />
        {count > 0 && <Badge count={count} />}
      </button>
      {open &&
        (phone ? (
          // Not inside the page's header: the sheet has one of its own.
          createPortal(
            <Dialog title={t('notifications.title')} onClose={() => setOpen(false)}>
              {content}
            </Dialog>,
            document.body,
          )
        ) : (
          <div
            ref={panel}
            id={id}
            role="group"
            aria-labelledby={`${id}title`}
            className="menu-panel absolute end-0 top-full z-30 mt-2 flex max-h-[calc(100dvh-6rem)] w-90 flex-col overflow-y-auto rounded-md border border-outline-variant bg-surface p-2 shadow-overlay"
          >
            {content}
          </div>
        ))}
    </div>
  );
}

function Badge({ count }: { count: number }) {
  const node = useRef<HTMLSpanElement>(null);
  // One more: it swells once. (The first one grows in, see step-done.)
  const before = useRef(count);
  useLayoutEffect(() => {
    if (count > before.current && canAnimate(node.current)) node.current.animate([{ transform: 'none' }, { transform: 'scale(1.3)' }, { transform: 'none' }], { duration: MOTION_ENTER_MS * 1.5, easing: EASE_ENTER });
    before.current = count;
  }, [count]);
  // It leaves as softly as it came: a copy fades out inside the bell, so it stays under the dark layer of a sheet.
  useLayoutEffect(() => {
    const badge = node.current!;
    const bell = badge.parentElement!;
    return () => {
      // Not when the whole header goes (logged out).
      queueMicrotask(() => {
        if (!bell.isConnected || badge.isConnected || !canAnimate(badge)) return;
        const copy = badge.cloneNode(true) as HTMLElement;
        copy.dataset.leaving = '';
        copy.style.animation = 'none';
        bell.append(copy);
        animateGhostOut(copy, copy, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.6)' }]);
      });
    };
  }, []);
  return (
    <span
      ref={node}
      dir="ltr"
      // Not text: the button's name says the whole number.
      data-count={count > 9 ? '9+' : count}
      className="step-done absolute end-0 top-0 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-error px-1 text-[0.6875rem]/none font-semibold text-on-error ring-2 ring-surface before:content-[attr(data-count)]"
    />
  );
}
