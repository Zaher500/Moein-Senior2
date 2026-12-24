import { useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { playExitGhost, playScrimExit } from '../lib/exitGhost';
import { Icon } from './Icon';

interface DialogProps {
  title: string;
  /** Close request: Escape, the × button or a Cancel button. Ignored while `busy`. */
  onClose: () => void;
  /** A request is running: the dialog cannot be closed until it ends. */
  busy?: boolean;
  /** role="alertdialog": a confirmation that interrupts the user (e.g. delete). */
  alert?: boolean;
  /** Id of the element that describes the dialog (aria-describedby). */
  describedBy?: string;
  /** A little wider (max-w-lg), for a dialog with a drop zone. */
  wide?: boolean;
  /** Phones: a sheet that slides up from the bottom, within reach of the thumb. */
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
export function Dialog({ title, onClose, busy = false, alert = false, describedBy, wide, sheet = false, children }: DialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isBusy = useEffectEvent(() => busy);
  const exit = useEffectEvent(() => (sheet ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : undefined));

  // Layout effect: the cleanup must close the dialog before React removes it from the page.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The page behind stops scrolling (index.css), which takes its scrollbar away: the width of
    // that scrollbar is kept as padding so nothing behind the dialog moves. Measured only when no
    // other modal is open (with one open, the scrollbar is already gone).
    if (!document.querySelector('dialog:modal')) {
      const root = document.documentElement;
      root.style.setProperty('--scrollbar-gap', `${Math.max(0, window.innerWidth - root.clientWidth)}px`);
    }
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();

    // Some browsers close a dialog on a second Escape even when "cancel" is prevented.
    // While a request runs it must stay open, so reopen it.
    const onNativeClose = () => {
      if (isBusy() && dialog.isConnected) dialog.showModal();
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

  return (
    <dialog
      ref={ref}
      role={alert ? 'alertdialog' : undefined}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      onCancel={onCancel}
      className={cn(
        'overflow-y-auto border border-outline-variant',
        sheet
          ? 'dialog-sheet mt-auto mr-(--scrollbar-gap) mb-0 ml-auto max-h-[85dvh] w-[calc(100%-var(--scrollbar-gap,0px))] max-w-lg sm:mx-auto rounded-t-lg border-b-0 pb-[env(safe-area-inset-bottom)]'
          : cn('m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-lg', wide ? 'max-w-lg' : 'max-w-md'),
        'bg-surface p-0 text-on-surface shadow-overlay backdrop:bg-scrim',
      )}
    >
      <header className={cn('flex items-center justify-between gap-4 border-b border-outline-variant px-6 py-4', sheet && 'sticky top-0 z-10 bg-surface')}>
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

/** The button row at the bottom of a dialog (Cancel first, the main action last). */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-3 pt-2">{children}</div>;
}
