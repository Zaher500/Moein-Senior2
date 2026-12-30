import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { backCloses } from '../lib/backCloses';
import { cn } from '../lib/cn';
import { playExitGhost, playScrimExit } from '../lib/exitGhost';
import { keepScrollbarGap } from '../lib/motion';
import { usePhone } from '../lib/usePhone';
import { Icon } from './Icon';
import { useSheetDrag } from './useSheetDrag';

interface DialogProps {
  title: string;
  /**
   * Close request: the × button, Escape, a press outside, Back, or a sheet pulled down. Never an answer:
   * for a confirmation it means "no". Ignored while `busy`.
   */
  onClose: () => void;
  /** A request is running: the dialog cannot be closed until it ends. */
  busy?: boolean;
  /** `onClose` only asks: the window stays until its owner takes it away (what is in it cannot be seen again). */
  asksFirst?: boolean;
  /** role="alertdialog": a confirmation that interrupts the user (e.g. delete). */
  alert?: boolean;
  /** Id of the element that describes the dialog (aria-describedby). */
  describedBy?: string;
  /** A little wider (max-w-lg), for a dialog with a drop zone. */
  wide?: boolean;
  /** A sheet from the bottom on wider screens too (on phones every dialog is one, within reach of the thumb). */
  sheet?: boolean;
  children: ReactNode;
}

/**
 * Modal dialog built on the native <dialog> and showModal(): the browser traps focus, makes the
 * page behind inert and puts the dialog in the top layer (above toasts, so a dialog shows its
 * own errors inside it).
 *
 * Open while mounted: render it conditionally ({open && <Dialog …/>}). Each opening then starts
 * with fresh form and request state. On unmount focus returns to the element that opened it.
 * Focus starts on the first element marked data-autofocus, else on the first focusable one.
 *
 * Motion: it fades and rises in (CSS, dialog[open]); on close a fading copy plays the exit, so
 * closing, focus return and the next click never wait.
 */
export function Dialog({ title, onClose, busy = false, asksFirst = false, alert = false, describedBy, wide, sheet: alwaysSheet = false, children }: DialogProps) {
  const { t } = useTranslation();
  const sheet = usePhone() || alwaysSheet;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const staysOpen = useEffectEvent(() => busy || asksFirst);
  const exit = useEffectEvent(() => (sheet ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : undefined));

  const requestClose = useEffectEvent(() => {
    if (!busy) onClose();
  });
  useSheetDrag(ref, sheet, busy, onClose);
  useEffect(() => backCloses(() => requestClose()), []);

  // Layout effect: the cleanup must close the dialog before React removes it from the page.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The page behind stops scrolling (index.css), which takes its scrollbar away: the width of
    // that scrollbar is kept as padding so nothing behind the dialog moves.
    keepScrollbarGap();
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();

    // Some browsers close a dialog on a second Escape (Android: Back) even when "cancel" is prevented.
    // While a request runs it must stay open, so reopen it.
    const onNativeClose = () => {
      // The browser sends "close" later. Open again by then: an old event (StrictMode's extra run in development).
      if (dialog.open || !dialog.isConnected) return;
      if (staysOpen()) dialog.showModal();
      requestClose();
    };
    dialog.addEventListener('close', onNativeClose);
    return () => {
      dialog.removeEventListener('close', onNativeClose);
      const rect = dialog.open ? dialog.getBoundingClientRect() : null;
      const keyframes = exit();
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
      // After React's commit: only a dialog that really left the page plays the exit (in
      // development, StrictMode runs this cleanup once at mount and the dialog is still there).
      queueMicrotask(() => {
        if (dialog.isConnected || !rect) return;
        playExitGhost(dialog, rect, keyframes);
        playScrimExit();
      });
    };
  }, []);

  // Escape fires "cancel". The parent decides whether to unmount the dialog.
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    if (!busy) onClose();
  };

  // A press outside: the browser sends it to the dialog itself. Only when it also began there (not a text
  // that was selected with the mouse up to the outside).
  const pressedOutside = useRef(false);
  const isOutside = ({ target, clientX: x, clientY: y }: MouseEvent) => {
    const box = ref.current?.getBoundingClientRect();
    return target === ref.current && !!box && (x < box.left || x > box.right || y < box.top || y > box.bottom);
  };

  return (
    <dialog
      ref={ref}
      role={alert ? 'alertdialog' : undefined}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      onCancel={onCancel}
      onPointerDown={(event) => (pressedOutside.current = isOutside(event.nativeEvent))}
      onClick={(event) => {
        if (pressedOutside.current && isOutside(event.nativeEvent) && !busy) onClose();
      }}
      className={cn(
        'overflow-y-auto overscroll-contain border border-outline-variant',
        sheet
          ? 'dialog-sheet mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-none rounded-t-lg border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] sm:max-w-lg sm:border-x'
          : cn('m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-lg', wide ? 'max-w-lg' : 'max-w-md'),
        'bg-surface p-0 text-on-surface shadow-overlay backdrop:bg-scrim',
      )}
    >
      <header className={cn('flex items-center justify-between gap-4 border-b border-outline-variant px-6 py-4', sheet && 'sticky top-0 z-10 bg-surface')}>
        {sheet && <span aria-hidden="true" className="absolute inset-x-0 top-1.5 mx-auto h-1 w-9 rounded-full bg-outline-variant" />}
        <h2 id={titleId} className="font-headline text-headline-sm text-on-surface [overflow-wrap:anywhere]">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label={t('common.close')}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="flex flex-col gap-4 p-6">{children}</div>
    </dialog>
  );
}

/** The button row at the bottom of a dialog (Cancel first, the main action last). In a sheet it is always in sight (index.css). */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="dialog-actions flex flex-wrap items-center justify-end gap-3 pt-2">{children}</div>;
}
