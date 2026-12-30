import { useEffect, useEffectEvent, type RefObject } from 'react';

/** For a small panel in the header: Escape closes it (`returnFocus`), and so does a press or the focus outside `root`. */
export function useDismiss(root: RefObject<HTMLElement | null>, open: boolean, onClose: (returnFocus: boolean) => void) {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close(true);
    };
    const onOutside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [root, open]);
}
