import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { formatDay } from '../lib/days';
import { playExitGhost } from '../lib/exitGhost';
import { trapTab } from '../lib/focusable';
import { usePhone } from '../lib/usePhone';
import { Calendar } from './Calendar';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

/** In a window lower than this the calendar has no room beside its field. */
const LOW_WINDOW_PX = 480;

interface DateFieldProps {
  label: string;
  /** What the calendar is called, when the label alone does not say for what. */
  title?: string;
  /** "YYYY-MM-DD", or '' until a day is chosen. */
  value: string;
  today: string;
  min: string;
  minNote: string;
  /** One line under the field. Its room is always there, so nothing moves when it comes. */
  hint?: string;
  /** In place of the hint. */
  error?: string;
  onChange: (day: string) => void;
}

/** A date in words. Pressed, it opens a calendar: beside the field, or as a sheet on phones. */
export function DateField({ label, title = label, value, today, min, minNote, hint, error, onChange }: DateFieldProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const choose = (day: string) => {
    setOpen(false);
    onChange(day);
  };
  const calendar = <Calendar value={value} today={today} min={min} minNote={minNote} onChoose={choose} />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label id={`${id}l`} htmlFor={id} className="text-label-md text-on-surface">
        {label}
      </label>
      <div className="relative">
        <button
          ref={button}
          id={id}
          type="button"
          data-invalid={!!error || undefined}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-labelledby={`${id}l ${id}v`}
          aria-describedby={`${id}h`}
          onClick={() => setOpen(!open)}
          className={cn(
            'flex min-h-12 w-full items-center justify-between gap-3 rounded-md border bg-surface px-3.5 py-2 text-start text-body-md transition-colors duration-(--motion-state) hover:bg-surface-container-low',
            error ? 'border-error' : open ? 'border-primary' : 'border-outline',
          )}
        >
          <span id={`${id}v`} className={value ? 'text-on-surface' : 'text-on-surface-variant'}>
            {value ? formatDay(value, i18n.language, 'long') : t('common.calendar.none')}
          </span>
          <Icon name="calendarToday" className="text-on-surface-variant" />
        </button>
        {open &&
          (phone || window.innerHeight < LOW_WINDOW_PX ? (
            <Dialog title={title} sheet onClose={() => setOpen(false)}>
              <div className="-mx-5 -my-3">{calendar}</div>
            </Dialog>
          ) : (
            <Popover title={title} button={button} onClose={() => setOpen(false)}>
              {calendar}
            </Popover>
          ))}
      </div>
      <p id={`${id}h`} className={cn('min-h-5 text-body-sm', error ? 'text-error' : 'text-on-surface-variant')}>
        {error ?? hint}
      </p>
    </div>
  );
}

interface PopoverProps {
  title: string;
  button: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  children: React.ReactNode;
}

/** Under the field, or over it; it scrolls with the page. Escape, and a press or the focus outside, close it. */
function Popover({ title, button, onClose, children }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const node = panel.current!;
    const opener = button.current;
    const field = opener!.getBoundingClientRect();
    const height = node.offsetHeight;
    const top = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
    const below = field.bottom + 4;
    const above = field.top - 4 - height;
    // No room on either side: over the field, and whole.
    const at = below + height <= window.innerHeight - 8 ? below : above >= top ? above : window.innerHeight - 8 - height;
    node.style.top = `${at - field.top}px`;
    node.style.transformOrigin = at < field.top ? 'bottom' : 'top';
    node.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    return () => {
      const inside = node.contains(document.activeElement);
      const box = node.getBoundingClientRect();
      if (inside) opener?.focus({ preventScroll: true });
      queueMicrotask(() => !node.isConnected && playExitGhost(node, box, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.98)' }]));
    };
  }, [button]);

  useEffect(() => {
    const onOutside = (event: Event) => {
      const target = event.target as Node;
      // The field closes it by itself.
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
    };
  }, [button]);

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={title}
      // A press between the days keeps the focus in here, instead of giving it to the page.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        } else trapTab(event.nativeEvent, panel.current!);
      }}
      className="date-popover outline-none absolute start-0 z-30 w-84 max-w-[calc(100vw-2rem)] rounded-lg border border-outline-variant bg-surface p-3 shadow-overlay"
    >
      {children}
    </div>
  );
}
