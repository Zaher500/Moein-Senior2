import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { focusableIn, trapTab } from '../../shared/lib/focusable';
import { inlineSign, keepScrollbarGap } from '../../shared/lib/motion';
import { Icon } from '../../shared/ui/Icon';

export const DRAWER_ID = 'nav-drawer';

interface NavDrawerProps {
  open: boolean;
  /** `returnFocus`: false when closing because the user navigated (focus then goes to the new page). */
  onClose: (returnFocus: boolean) => void;
  children: ReactNode;
}

/**
 * Modal navigation below 1024 px. Focus moves in and is trapped, Escape and the scrim close it,
 * and the page behind is made inert by the shell. Slides in from the inline-start side, and out
 * again as a copy (the real drawer is gone at once, so focus and the next click never wait).
 */
export function NavDrawer({ open, onClose, children }: NavDrawerProps) {
  const { t } = useTranslation();
  const panel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useEffectEvent((returnFocus: boolean) => onClose(returnFocus));

  useEffect(() => {
    if (!open || !panel.current) return;
    const root = panel.current;
    // Start on the current page's link, else the first control.
    (root.querySelector<HTMLElement>('[aria-current="page"]') ?? focusableIn(root)[0])?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      } else {
        trapTab(event, root);
      }
    };
    // The page behind must not scroll while the drawer is open.
    keepScrollbarGap();
    document.documentElement.dataset.drawer = 'open';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      delete document.documentElement.dataset.drawer;
    };
  }, [open]);

  // Exit: when it closes, a copy slides out towards the inline start while its scrim fades.
  useLayoutEffect(() => {
    if (!open) return;
    const node = root.current;
    return () => {
      queueMicrotask(() => {
        if (!node || node.isConnected) return; // still open (StrictMode's extra run in development)
        const ghost = createExitGhost(node, new DOMRect(0, 0, window.innerWidth, window.innerHeight));
        if (!ghost) return;
        const ghostPanel = ghost.querySelector<HTMLElement>('.drawer-panel');
        const ghostScrim = ghost.querySelector<HTMLElement>('.drawer-scrim');
        ghostPanel?.classList.remove('drawer-panel'); // no enter animation on the copy
        ghostScrim?.classList.remove('drawer-scrim');
        if (ghostPanel) animateGhostOut(ghost, ghostPanel, [{ transform: 'none' }, { transform: `translateX(${-100 * inlineSign(ghost)}%)` }]);
        if (ghostScrim) ghostScrim.dataset.scrim = '';
        if (ghostScrim) animateGhostOut(ghost, ghostScrim, [{ opacity: 1 }, { opacity: 0 }]);
      });
    };
  }, [open]);

  if (!open) return null;

  return (
    <div ref={root} className="fixed inset-0 z-40 lg:hidden">
      <div aria-hidden="true" className="drawer-scrim absolute inset-0 bg-scrim" onClick={() => onClose(true)} />
      <div
        ref={panel}
        id={DRAWER_ID}
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.label')}
        className="drawer-panel absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto bg-surface p-5 ps-[max(1.25rem,env(safe-area-inset-left),env(safe-area-inset-right))] shadow-overlay"
      >
        <button
          type="button"
          onClick={() => onClose(true)}
          aria-label={t('shell.closeMenu')}
          className="inline-flex size-9 items-center justify-center self-end rounded-md border border-outline-variant text-on-surface hover:bg-surface-container-low"
        >
          <Icon name="close" />
        </button>
        {children}
      </div>
    </div>
  );
}
