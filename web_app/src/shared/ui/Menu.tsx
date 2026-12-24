import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../lib/cn';
import { playExitGhost } from '../lib/exitGhost';
import { Icon, type IconName } from './Icon';

export interface MenuItem {
  label: string;
  icon: IconName;
  onSelect: () => void;
  /** Destructive (Delete): error colour. */
  danger?: boolean;
}

interface MenuProps {
  /** The button's accessible name; include the item's name ("Options for Week 3"). */
  label: string;
  items: MenuItem[];
  className?: string;
}

/**
 * "⋯" button with a menu (WAI-ARIA menu button). Click, Enter, Space or ↓ open it on the first
 * item, ↑ on the last; ↑ ↓ Home End move; Escape closes and returns focus to the button; Tab, a
 * click or focus outside close it. It opens below the button, aligned to its inline end (so to its
 * left in RTL), and moves above or sideways when the screen has no room.
 */
export function Menu({ label, items, className }: MenuProps) {
  const [open, setOpen] = useState<'first' | 'last' | null>(null);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = (returnFocus: boolean) => {
    const node = panel.current;
    playExitGhost(node, node?.getBoundingClientRect() ?? null, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.98)' }]);
    setOpen(null);
    if (returnFocus) button.current?.focus();
  };
  const onOutside = useEffectEvent((event: Event) => {
    if (!root.current?.contains(event.target as Node)) close(false);
  });

  // Before paint: focus the first or last item and keep the panel inside the screen.
  useLayoutEffect(() => {
    const node = panel.current;
    if (!open || !node) return;
    const rect = node.getBoundingClientRect();
    // The screen's bottom, or the top of a bar stuck there (data-bottom-bar, course page on phones).
    const bottom = document.querySelector('[data-bottom-bar]')?.getBoundingClientRect().top || window.innerHeight;
    if (rect.bottom > bottom - 8 && rect.top - rect.height - (button.current?.offsetHeight ?? 0) > 8) {
      node.classList.replace('top-full', 'bottom-full');
      node.classList.replace('mt-1', 'mb-1');
    }
    const shift = Math.max(0, 8 - rect.left) || Math.min(0, window.innerWidth - 8 - rect.right);
    if (shift) node.style.translate = `${shift}px`;
    const buttons = node.querySelectorAll('button');
    buttons[open === 'first' ? 0 : buttons.length - 1]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const listener = (event: Event) => onOutside(event);
    document.addEventListener('pointerdown', listener);
    document.addEventListener('focusin', listener);
    return () => {
      document.removeEventListener('pointerdown', listener);
      document.removeEventListener('focusin', listener);
    };
  }, [open]);

  const onButtonKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    setOpen(event.key === 'ArrowUp' ? 'last' : 'first');
  };

  const onMenuKey = (event: KeyboardEvent) => {
    const buttons = [...(panel.current?.querySelectorAll('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const n = buttons.length;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1 + n, Home: 0, End: n - 1 }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      buttons[next % n]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    // Above the stretched card link (z-10), and above the next row's or card's menu while open.
    <div ref={root} className={cn('relative shrink-0', open ? 'z-30' : 'z-10', className)}>
      <button
        ref={button}
        type="button"
        id={`${id}b`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(false) : setOpen('first'))}
        onKeyDown={onButtonKey}
        className={cn(
          'inline-flex size-9 items-center justify-center rounded-md text-on-surface-variant transition-colors duration-(--motion-state) hover:bg-surface-container hover:text-on-surface',
          open && 'bg-surface-container text-on-surface',
        )}
      >
        <Icon name="moreHoriz" />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-labelledby={`${id}b`}
          onKeyDown={onMenuKey}
          className="menu-panel absolute end-0 top-full mt-1 flex w-max min-w-40 flex-col rounded-md border border-outline-variant bg-surface p-1 shadow-overlay"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close(true);
                item.onSelect();
              }}
              className={cn(
                'flex items-center gap-3 rounded-sm px-3 py-2 text-start text-label-lg',
                item.danger ? 'text-error hover:bg-error-container hover:text-on-error-container' : 'text-on-surface hover:bg-surface-container-low',
              )}
            >
              <Icon name={item.icon} size={18} />
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
