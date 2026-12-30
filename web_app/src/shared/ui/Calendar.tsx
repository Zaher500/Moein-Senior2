import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { addDays, addMonths, formatDay, monthOf, weekdayOf, weeksOf } from '../lib/days';
import { canAnimate, EASE_ENTER, inlineSign, MOTION_ENTER_MS } from '../lib/motion';
import { Icon } from './Icon';

const LAST_DAY = '2099-12-31';
/** Pushed this part of its width, or quickly, the next month comes. */
const FAR = 0.25;
const FLICK_PX = 24;
const FLICK_PX_PER_MS = 0.4;

interface CalendarProps {
  /** '' until a day is chosen. */
  value: string;
  today: string;
  /** The first day that can be chosen. */
  min: string;
  /** Why the days before it cannot. */
  minNote: string;
  onChoose: (day: string) => void;
}

/**
 * One month at a time, or the months of a year. The ARIA date picker pattern: one day can be reached with Tab, the
 * arrow keys go from day to day (← → as they are seen, ↑ ↓ a week), Home and End to the ends of the week,
 * Page Up and Down to other months, with Shift to other years. Enter chooses.
 */
export function Calendar({ value, today, min, minNote, onChoose }: CalendarProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  /** The day that has the focus, or would get it. Its month is the one that is shown. */
  const [cursor, setCursor] = useState(value > min ? value : min);
  const [view, setView] = useState<'days' | 'months'>('days');
  const month = monthOf(cursor);
  const firstMonth = monthOf(min);

  // The keyboard takes the focus along; the arrow buttons and the finger do not.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    root.current?.querySelector<HTMLElement>('[data-cursor]')?.focus({ preventScroll: true });
  }, [cursor, view]);

  /** To another month, but not to one without a day that can be chosen. */
  const inRange = (day: string) => (day < min ? min : day > LAST_DAY ? LAST_DAY : day);
  const goMonths = (count: number) => setCursor(inRange(addMonths(cursor, count)));
  const showView = (next: typeof view) => {
    moved.current = true;
    setView(next);
  };

  const step = view === 'days' ? 1 : 12;
  const atStart = view === 'days' ? month <= firstMonth : cursor.slice(0, 4) <= min.slice(0, 4);
  const atEnd = view === 'days' ? month >= monthOf(LAST_DAY) : cursor.slice(0, 4) >= LAST_DAY.slice(0, 4);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const forward = inlineSign(event.currentTarget);
    const side = event.key === 'ArrowRight' ? forward : event.key === 'ArrowLeft' ? -forward : 0;
    const row = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const page = event.key === 'PageDown' ? 1 : event.key === 'PageUp' ? -1 : 0;
    let next: string | undefined;
    if (page) next = inRange(addMonths(cursor, page * (event.shiftKey ? 12 : step)));
    else if (view === 'months') next = side || row ? inRange(addMonths(cursor, side + row * 3)) : undefined;
    else if (side || row) next = addDays(cursor, side + row * 7);
    else if (event.key === 'Home') next = addDays(cursor, -weekdayOf(cursor));
    else if (event.key === 'End') next = addDays(cursor, 6 - weekdayOf(cursor));
    if (!next) return;
    event.preventDefault();
    // A day that cannot be chosen can still be reached and heard, in the months that are shown.
    if (monthOf(next) < firstMonth || next > LAST_DAY || next === cursor) return;
    moved.current = true;
    setCursor(next);
  };

  return (
    <div ref={root} className="flex flex-col gap-1 select-none">
      <div className="flex items-center justify-between">
        <Turn icon="chevronLeft" label={t(view === 'days' ? 'common.calendar.previousMonth' : 'common.calendar.previousYear')} disabled={atStart} onClick={() => goMonths(-step)} />
        <button
          type="button"
          aria-expanded={view === 'months'}
          onClick={() => (view === 'days' ? showView('months') : showView('days'))}
          className="flex min-h-11 items-center gap-1 rounded-md ps-3 pe-2 font-headline text-title-md text-on-surface transition-colors duration-(--motion-state) hover:bg-surface-container"
        >
          <span id={titleId} aria-live="polite">
            {view === 'days' ? formatDay(cursor, language, 'month') : cursor.slice(0, 4)}
          </span>
          <Icon name="expandMore" className={cn('text-on-surface-variant transition-transform duration-(--motion-state)', view === 'months' && 'rotate-180')} />
        </button>
        <Turn icon="chevronRight" label={t(view === 'days' ? 'common.calendar.nextMonth' : 'common.calendar.nextYear')} disabled={atEnd} onClick={() => goMonths(step)} />
      </div>
      {view === 'days' ? (
        <Months month={month} canGoBack={!atStart} canGoOn={!atEnd} onTurn={goMonths}>
          {(shown) => <Month month={shown} cursor={shown === month ? cursor : null} {...{ value, today, min, titleId, language, onKeyDown, onChoose }} />}
        </Months>
      ) : (
        <div role="group" aria-labelledby={titleId} onKeyDown={onKeyDown} className={cn('content-enter grid grid-cols-3 grid-rows-4 gap-2 py-1', GRID_HEIGHT)}>
          {Array.from({ length: 12 }, (_, i) => `${cursor.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`).map((one) => {
            const blocked = one < firstMonth;
            return (
              <button
                key={one}
                type="button"
                data-cursor={one === month || undefined}
                tabIndex={one === month ? 0 : -1}
                aria-disabled={blocked || undefined}
                aria-pressed={one === monthOf(value)}
                aria-label={formatDay(`${one}-01`, language, 'month')}
                onClick={() => {
                  if (blocked) return;
                  setCursor(inRange(addMonths(cursor, Number(one.slice(5)) - Number(month.slice(5)))));
                  showView('days');
                }}
                className={cn(
                  'rounded-md text-body-md',
                  one === monthOf(value) ? CHOSEN : blocked ? 'cursor-not-allowed text-on-surface-variant opacity-45' : 'text-on-surface hover:bg-surface-container',
                  one === monthOf(today) && one !== monthOf(value) && TODAY,
                )}
              >
                {formatDay(`${one}-01`, language, 'monthName')}
              </button>
            );
          })}
        </div>
      )}
      {/* In every month: the calendar is always as high, without an empty line. */}
      <p className="px-2 text-body-sm text-on-surface-variant">{minNote}</p>
    </div>
  );
}

const CHOSEN = 'bg-primary font-medium text-on-primary';
const TODAY = 'border border-primary font-medium';
const BLOCKED = 'cursor-not-allowed text-on-surface-variant line-through';
/** Six weeks and the names of the days. */
const ROW = 'h-11 sm:h-10 max-sm:short:h-10';
const GRID_HEIGHT = 'h-[18rem] sm:h-[16.5rem] max-sm:short:h-[16.5rem]';

function Turn({ icon, label, disabled, onClick }: { icon: 'chevronLeft' | 'chevronRight'; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      // Not `disabled`: the focus would be lost at the last month.
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      className={cn('flex size-11 items-center justify-center rounded-md transition-colors duration-(--motion-state)', disabled ? 'cursor-not-allowed text-on-surface-variant opacity-40' : 'text-on-surface hover:bg-surface-container')}
    >
      <Icon name={icon} size={24} />
    </button>
  );
}

interface MonthsProps {
  month: string;
  canGoBack: boolean;
  canGoOn: boolean;
  onTurn: (count: 1 | -1) => void;
  children: (month: string) => React.ReactNode;
}

/** The month with the ones before and after it at its sides, out of sight: they slide in, and follow a finger. */
function Months({ month, canGoBack, canGoOn, onTurn, children }: MonthsProps) {
  const track = useRef<HTMLDivElement>(null);
  const shown = useRef(month);
  /** Where the finger let go; the month goes on from there. */
  const pushed = useRef(0);

  const slideFrom = (x: number) => {
    if (x && canAnimate(track.current)) track.current.animate([{ transform: `translateX(${x}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
  };
  useLayoutEffect(() => {
    if (shown.current === month) return;
    const node = track.current!;
    const back = month < shown.current;
    const beside = addMonths(`${shown.current}-01`, back ? -1 : 1).startsWith(month);
    shown.current = month;
    const from = pushed.current;
    pushed.current = 0;
    // A far month is not at the side: it is simply there.
    if (!beside) return;
    const width = node.offsetWidth;
    // Turned again while it still slides: it goes on from where it is.
    const now = from || (canAnimate(node) ? new DOMMatrix(getComputedStyle(node).transform).m41 : 0);
    node.getAnimations?.().forEach((animation) => animation.cancel());
    const start = now + (back ? -1 : 1) * inlineSign(node) * width;
    slideFrom(Math.max(-width, Math.min(width, start)));
  }, [month]);

  const touch = useRef<{ x: number; y: number; at: number; dragging: boolean } | null>(null);
  /** How far the months are moved, and to which one that leads. At the first and last month they only give a little. */
  const way = (event: PointerEvent) => {
    const dx = event.clientX - touch.current!.x;
    const turn = dx * inlineSign(track.current!) < 0 ? 1 : -1;
    const open = turn > 0 ? canGoOn : canGoBack;
    return { dx: open ? dx : dx / 6, turn, open } as const;
  };
  const onPointerMove = (event: PointerEvent) => {
    const from = touch.current;
    if (!from) return;
    const [across, down] = [Math.abs(event.clientX - from.x), Math.abs(event.clientY - from.y)];
    if (!from.dragging) {
      if (across < 8 || across <= down) return;
      from.dragging = true;
      from.x = event.clientX; // from here on, without a jump
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    track.current!.style.transform = `translateX(${way(event).dx}px)`;
  };
  const onPointerEnd = (event: PointerEvent) => {
    const from = touch.current;
    if (!from?.dragging) return void (touch.current = null);
    const { dx, turn, open } = way(event);
    touch.current = null;
    const node = track.current!;
    node.style.transform = '';
    const quick = Math.abs(dx) > FLICK_PX && Math.abs(dx) / (event.timeStamp - from.at) > FLICK_PX_PER_MS;
    if (event.type === 'pointerup' && open && (quick || Math.abs(dx) > node.offsetWidth * FAR)) {
      pushed.current = dx;
      onTurn(turn);
    } else slideFrom(dx);
  };

  return (
    <div
      className="touch-pan-y overflow-hidden"
      onPointerDown={(event) => (touch.current = event.pointerType !== 'mouse' && event.isPrimary ? { x: event.clientX, y: event.clientY, at: event.timeStamp, dragging: false } : null)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <div ref={track} className="relative">
        {[-1, 0, 1].map((side) => {
          const one = monthOf(addMonths(`${month}-01`, side));
          return (
            <div key={one} inert={side !== 0} className={cn('w-full', side !== 0 && 'absolute top-0', side < 0 && '-start-full', side > 0 && 'start-full')}>
              {children(one)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface MonthProps extends Pick<CalendarProps, 'value' | 'today' | 'min' | 'onChoose'> {
  month: string;
  /** Null: this month is only at the side. */
  cursor: string | null;
  titleId: string;
  language: string;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

function Month({ month, cursor, value, today, min, titleId, language, onKeyDown, onChoose }: MonthProps) {
  const { t } = useTranslation();
  const weeks = weeksOf(month);
  return (
    <table role="grid" aria-labelledby={titleId} onKeyDown={onKeyDown} className={cn('w-full table-fixed border-separate border-spacing-0', GRID_HEIGHT)}>
      <thead>
        <tr>
          {weeks[0].map((day) => (
            <th key={day} scope="col" abbr={formatDay(day, language, 'dayName')} className="h-6 text-center text-label-md text-on-surface-variant">
              {formatDay(day, language, 'dayLetter')}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]}>
            {week.map((day) => {
              const date = Number(day.slice(8));
              if (monthOf(day) !== month) {
                return (
                  <td key={day} role="gridcell" aria-disabled="true" className="p-0">
                    <span aria-hidden="true" className={cn('flex items-center justify-center text-body-md text-on-surface-variant opacity-45', ROW)}>
                      {date}
                    </span>
                  </td>
                );
              }
              const blocked = day < min;
              const chosen = day === value;
              return (
                <td key={day} role="gridcell" aria-selected={chosen} className="p-0">
                  <button
                    type="button"
                    data-day={day}
                    data-cursor={day === cursor || undefined}
                    data-autofocus={day === cursor || undefined}
                    tabIndex={day === cursor ? 0 : -1}
                    aria-disabled={blocked || undefined}
                    aria-current={day === today ? 'date' : undefined}
                    aria-label={day === today ? t('common.calendar.today', { date: formatDay(day, language, 'long') }) : formatDay(day, language, 'long')}
                    onClick={() => !blocked && onChoose(day)}
                    className={cn(
                      'flex w-full items-center justify-center rounded-md text-body-md focus-visible:-outline-offset-2',
                      ROW,
                      chosen ? CHOSEN : blocked ? BLOCKED : 'text-on-surface hover:bg-surface-container',
                      day === today && !chosen && TODAY,
                    )}
                  >
                    {date}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
