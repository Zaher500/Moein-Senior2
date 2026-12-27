import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrentUser } from '../../features/auth/guards';
import { logOut } from '../../features/auth/logOut';
import { Icon } from '../../shared/ui/Icon';

const itemClass =
  'flex w-full items-center gap-3 rounded-sm px-3 py-2 text-start text-label-lg text-on-surface hover:bg-surface-container-low';

/**
 * Avatar button that discloses a small panel: who is signed in, Settings and Log out.
 * A disclosure (not an ARIA menu): plain links and buttons, Tab moves through them,
 * Escape or a click outside closes it and returns focus to the button.
 */
export function AccountMenu() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const initial = [...user.username.trim()][0]?.toLocaleUpperCase() ?? '?';

  const close = useEffectEvent((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2.5 rounded-md p-1 text-on-surface hover:bg-surface-container-low"
      >
        {/* In the text font: its Latin letters are there already, the headline font's would be 32 kB for this one. */}
        <span
          aria-hidden="true"
          className="flex size-9 items-center justify-center rounded-full bg-primary text-label-lg text-on-primary"
        >
          {initial}
        </span>
        {/* Name from content (visible username first, then a hidden label), so it matches what is seen. */}
        {/* Plain spans, not NameText: the shell chunk would share it with the pages and split it into
            its own request (+150 ms LCP, measured). Same effect: cut at the name's own end, UI alignment. */}
        <span dir="auto" className="hidden max-w-40 truncate-text text-label-lg text-align-match-parent sm:inline">
          {user.username}
        </span>{' '}
        <span className="sr-only">{t('shell.accountMenu')}</span>
        <Icon name="expandMore" size={18} className={open ? 'rotate-180' : undefined} />
      </button>

      {open && (
        <div
          id={panelId}
          className="absolute end-0 top-full z-30 mt-2 flex w-60 flex-col gap-1 rounded-md border border-outline-variant bg-surface p-2 shadow-overlay"
        >
          <p className="px-3 pt-1.5 pb-2 text-label-lg text-on-surface">
            <span dir="auto" className="block truncate-text text-align-match-parent">
              {user.username}
            </span>
            <span dir="ltr" className="block truncate-text text-body-sm text-on-surface-variant text-align-match-parent">
              {user.email}
            </span>
          </p>
          <div className="border-t border-outline-variant" />
          <Link to="/settings" onClick={() => setOpen(false)} className={itemClass}>
            <Icon name="settings" />
            {t('nav.settings')}
          </Link>
          <button type="button" onClick={() => void logOut()} className={itemClass}>
            <Icon name="logout" />
            {t('auth.logout')}
          </button>
        </div>
      )}
    </div>
  );
}
