import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../lib/cn';
import { animateGhostOut, createExitGhost, playExitGhost } from '../lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../lib/motion';
import { useReducedMotion } from '../../theme/useReducedMotion';
import { buttonClass } from './Button';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

type ToastTone = 'success' | 'error' | 'info';

/**
 * Why a toast closed: its time ran out, the user closed it (X), the user clicked its action,
 * a newer toast pushed it out (at most 3 are shown), or code closed it (dismiss with 'cleared').
 */
export type ToastCloseReason = 'expired' | 'dismissed' | 'action' | 'replaced' | 'cleared';

export interface ToastAction {
  label: string;
  onClick: () => void;
  /** Shown as a filled button with this icon: an action the student should not miss (Undo, Read it). */
  icon?: IconName;
  /** The toast stays open after the click, because the owner updates it (e.g. Retry). */
  keepOpen?: boolean;
}

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  /** One optional button, e.g. "Log in". Clicking it also closes the toast, unless `keepOpen`. */
  action?: ToastAction;
  /** Auto-close delay; null = stays until closed or updated. Default 5 s, or 8 s for errors and toasts with an action. */
  durationMs?: number | null;
  /** Shows the time left: a shrinking bar, or the seconds when the OS asks for less motion. */
  countdown?: boolean;
  /** Something is running: a spinner in place of the icon. */
  busy?: boolean;
  /** Along the lower edge: how far the running thing is. Its text says the same, so it is not read out. */
  bar?: ReactNode;
  /** When the time runs out, or X is pressed before, call this instead of closing (the owner then updates the toast). */
  onExpire?: () => void;
  /** False: no X, because what is running ends soon and the toast then says how. Default true. */
  closable?: boolean;
  /** Called once when the toast closes, with the reason. */
  onClose?: (reason: ToastCloseReason) => void;
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  durationMs: number | null;
  countdown: boolean;
  busy: boolean;
  bar?: ReactNode;
  closable: boolean;
  onExpire?: () => void;
  onClose?: ToastOptions['onClose'];
  /** Changes when a new countdown starts (show, or update with a durationMs). */
  run: number;
}

interface ToastApi {
  show: (options: ToastOptions) => number;
  /**
   * Changes an open toast in place: the old content fades into the new one. A `durationMs` in the changes starts a new countdown. False if it is gone.
   */
  update: (id: number, changes: Partial<ToastOptions>) => boolean;
  /** Closes a toast; does nothing if it is already gone. */
  dismiss: (id: number, reason?: ToastCloseReason) => void;
}

/** Of the page, not of a provider: who keeps the id of a toast never meets another one with it. */
let nextId = 1;
const ToastContext = createContext<ToastApi | null>(null);
/** At most 3 toasts, one on phones; a newer one pushes the oldest out ('replaced'). */
const maxVisible = () => (window.matchMedia?.('(width < 40rem)').matches ? 1 : 3);

// Room at the end of the page for the toasts (--toast-space, used by the shell's <main>), so the
// last row can always be scrolled above them. It grows with the toasts and shrinks only when the
// page changes (resetToastSpace), so the page never jumps when a toast closes.
let toastsHeight = 0;
let toastSpace = 0;
function setToastSpace(px: number) {
  const root = document.documentElement;
  const toPageEnd = root.scrollHeight - window.scrollY - window.innerHeight;
  const grow = px - toastSpace;
  toastSpace = px;
  root.style.setProperty('--toast-space', `${px}px`);
  // The end of the page was in sight: keep it there, above the toasts. (The shell's <main> has no
  // transition, so its new padding counts at once, also with the reduced-motion rule in index.css.)
  if (grow > 0 && toPageEnd < px) window.scrollBy(0, toPageEnd + grow);
}
/** Makes room for the toasts where they are now. Also for a page whose bottom bar, which they sit above, has just appeared. */
export function measureToasts() {
  const node = document.querySelector('.toast-region');
  toastsHeight = node?.querySelector('[data-toast]') ? window.innerHeight - node.getBoundingClientRect().top : 0;
  if (toastsHeight > toastSpace) setToastSpace(toastsHeight);
}
/** A new page: the room shrinks to what the toasts on screen need. */
export function resetToastSpace() {
  if (toastSpace !== toastsHeight) setToastSpace(toastsHeight);
}

const toneStyle: Record<ToastTone, { border: string; icon: IconName; iconColor: string }> = {
  success: { border: 'border-success', icon: 'checkCircle', iconColor: 'text-success' },
  error: { border: 'border-error', icon: 'error', iconColor: 'text-error' },
  info: { border: 'border-outline', icon: 'info', iconColor: 'text-primary' },
};

const defaultDuration = (tone: ToastTone, action: ToastAction | undefined) => (tone === 'error' || action ? 8000 : 5000);

interface ToastProviderProps {
  children: ReactNode;
  dismissLabel: string;
  /** The seconds left, shown in place of the bar when the OS asks for less motion. */
  secondsLabel?: (seconds: number) => string;
}

export function ToastProvider({ children, dismissLabel, secondsLabel = (s) => `${s} s` }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // The list also lives in a ref, so onClose runs outside React's state updaters (exactly once).
  const list = useRef<ToastItem[]>([]);
  const nextRun = useRef(1);
  // On-screen elements, for the exit animation (a fading copy; the toast itself goes at once).
  const nodes = useRef(new Map<number, HTMLElement>());

  const setList = (next: ToastItem[]) => {
    list.current = next;
    setToasts(next);
  };

  const playExit = (id: number) => {
    const node = nodes.current.get(id);
    playExitGhost(node ?? null, node?.getBoundingClientRect() ?? null, [
      { opacity: 1 },
      { opacity: 0, transform: 'translateY(0.5rem)' },
    ]);
  };

  const dismiss = useCallback((id: number, reason: ToastCloseReason = 'dismissed') => {
    const item = list.current.find((t) => t.id === id);
    if (!item) return;
    playExit(id);
    setList(list.current.filter((t) => t !== item));
    item.onClose?.(reason);
  }, []);

  const show = useCallback((options: ToastOptions) => {
    const id = nextId++;
    const tone = options.tone ?? 'info';
    const item: ToastItem = {
      id,
      message: options.message,
      tone,
      action: options.action,
      durationMs: options.durationMs === undefined ? defaultDuration(tone, options.action) : options.durationMs,
      countdown: options.countdown ?? false,
      busy: options.busy ?? false,
      bar: options.bar,
      closable: options.closable ?? true,
      onExpire: options.onExpire,
      onClose: options.onClose,
      run: nextRun.current++,
    };
    const next = [...list.current, item];
    const max = maxVisible();
    const pushedOut = next.slice(0, -max);
    for (const old of pushedOut) playExit(old.id);
    setList(next.slice(-max));
    for (const old of pushedOut) old.onClose?.('replaced');
    return id;
  }, []);

  const update = useCallback((id: number, changes: Partial<ToastOptions>) => {
    const old = list.current.find((t) => t.id === id);
    if (!old) return false;
    const has = (key: keyof ToastOptions) => Object.hasOwn(changes, key);
    const tone = changes.tone ?? old.tone;
    const action = has('action') ? changes.action : old.action;
    const item: ToastItem = {
      ...old,
      message: changes.message ?? old.message,
      tone,
      action,
      countdown: changes.countdown ?? old.countdown,
      busy: changes.busy ?? old.busy,
      bar: has('bar') ? changes.bar : old.bar,
      closable: changes.closable ?? old.closable,
      onExpire: has('onExpire') ? changes.onExpire : old.onExpire,
      onClose: has('onClose') ? changes.onClose : old.onClose,
      durationMs: has('durationMs') ? (changes.durationMs === undefined ? defaultDuration(tone, action) : changes.durationMs) : old.durationMs,
      run: has('durationMs') ? nextRun.current++ : old.run,
    };
    // A copy of what it said fades away on top of what it says now: same place, same size.
    const node = nodes.current.get(id) ?? null;
    const ghost = createExitGhost(node, node?.getBoundingClientRect() ?? null);
    if (ghost) animateGhostOut(ghost, ghost, [{ opacity: 1 }, { opacity: 0 }], MOTION_ENTER_MS);
    setList(list.current.map((t) => (t === old ? item : t)));
    return true;
  }, []);

  const expire = useCallback(
    (id: number) => {
      const item = list.current.find((t) => t.id === id);
      if (item?.onExpire) item.onExpire();
      else dismiss(id, 'expired');
    },
    [dismiss],
  );

  const register = useCallback((id: number, node: HTMLElement | null) => {
    if (node) nodes.current.set(id, node);
    else nodes.current.delete(id);
  }, []);

  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = region.current;
    if (!node || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measureToasts);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const api = useMemo(() => ({ show, update, dismiss }), [show, update, dismiss]);
  const shown = toasts.map((t) => (
    <ToastView key={t.id} toast={t} onDismiss={dismiss} onExpire={expire} register={register} dismissLabel={dismissLabel} secondsLabel={secondsLabel} />
  ));

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* The live region exists from the start, so screen readers notice new toasts. Errors are alerts inside it. */}
      <div ref={region} className="toast-region pointer-events-none fixed inset-x-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] bottom-4 z-50 flex flex-col gap-2 sm:inset-x-auto sm:end-[max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))] sm:w-96">
        <div aria-live="polite" className="flex flex-col gap-2">
          {shown}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

interface ToastViewProps {
  toast: ToastItem;
  onDismiss: (id: number, reason: ToastCloseReason) => void;
  onExpire: (id: number) => void;
  register: (id: number, node: HTMLElement | null) => void;
  dismissLabel: string;
  secondsLabel: (seconds: number) => string;
}

// How the user last interacted: keyboard focus pauses a countdown, focus from a click or tap does
// not (it is not :focus-visible). Tracked once, for every toast.
let lastInput: 'keyboard' | 'pointer' = 'pointer';
let inputTracked = false;
function trackInput() {
  if (inputTracked || typeof document === 'undefined') return;
  inputTracked = true;
  document.addEventListener('keydown', () => (lastInput = 'keyboard'), true);
  document.addEventListener('pointerdown', () => (lastInput = 'pointer'), true);
}

function isKeyboardFocus(element: Element): boolean {
  if (lastInput !== 'keyboard') return false;
  try {
    return element.matches(':focus-visible');
  } catch {
    return true; // a browser (or jsdom) without :focus-visible: the last input decides
  }
}

function ToastView({ toast, onDismiss, onExpire, register, dismissLabel, secondsLabel }: ToastViewProps) {
  // The countdown pauses only while the student is on the toast on purpose (WCAG 2.2.1): a mouse
  // or pen that really moves over it, or keyboard focus inside it. Never for a tap (touch has no
  // hover, and its emulated mouse "stays" where the finger was), a pointer that was already there
  // when the toast appeared (the browser then sends enter events without any movement), focus
  // from a click, a hidden or unfocused window, or a re-render.
  const [pointerOver, setPointerOver] = useState(false);
  const [keyboardInside, setKeyboardInside] = useState(false);
  const paused = pointerOver || keyboardInside;
  const reducedMotion = useReducedMotion();
  const expire = useEffectEvent(() => onExpire(toast.id));
  const root = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLSpanElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);

  useEffect(trackInput, []);

  // One timer drives both the countdown and the bar, so they never disagree. `left` is the time
  // left of the current countdown; a pause keeps it, and the countdown continues from there. The
  // time is measured on the clock (a deadline), so a late timer (background tab) does not stretch it.
  const left = useRef<{ run: number; ms: number } | null>(null);
  // Whole seconds left, for the reduced-motion display (updated by the same timer).
  const [shown, setShown] = useState<{ run: number; seconds: number } | null>(null);

  useEffect(() => {
    const total = toast.durationMs;
    if (total === null) return;
    if (left.current?.run !== toast.run) left.current = { run: toast.run, ms: total };
    const state = left.current;
    const barElement = toast.countdown ? bar.current : null;
    const showFraction = () => barElement?.style.setProperty('transform', `scaleX(${Math.max(0, state.ms) / total})`);
    if (paused) {
      showFraction();
      return;
    }
    const deadline = Date.now() + state.ms;
    // The bar shrinks from where it is to empty in exactly the time left.
    const animation =
      barElement && typeof barElement.animate === 'function'
        ? barElement.animate([{ transform: `scaleX(${state.ms / total})` }, { transform: 'scaleX(0)' }], {
            duration: state.ms,
            easing: 'linear',
            fill: 'forwards',
          })
        : null;
    let timer = 0;
    // With a countdown the timer wakes at each whole second (to show the seconds); otherwise once.
    const schedule = () => {
      const wait = toast.countdown ? Math.min(state.ms, state.ms % 1000 || 1000) : state.ms;
      timer = window.setTimeout(() => {
        state.ms = deadline - Date.now();
        if (state.ms <= 0) {
          expire();
          return;
        }
        setShown({ run: state.run, seconds: Math.ceil(state.ms / 1000) });
        schedule();
      }, wait);
    };
    schedule();
    return () => {
      window.clearTimeout(timer);
      state.ms = Math.max(0, deadline - Date.now());
      animation?.cancel();
      showFraction();
    };
  }, [paused, toast.run, toast.durationMs, toast.countdown, reducedMotion]);

  // The focused button can disappear while focused (Undo gives way to the spinner, Retry to the
  // next state, X to nothing while it runs). Keep keyboard focus in the toast instead of losing it.
  useLayoutEffect(() => {
    const node = root.current;
    if (keyboardInside && node && !node.contains(document.activeElement)) (closeButton.current?.disabled ? node : closeButton.current)?.focus();
  }, [keyboardInside, toast.action, toast.busy, toast.closable]);

  // It never gets smaller while it is open, and a longer text lets it rise instead of jump.
  const height = useRef(0);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const now = node.offsetHeight;
    const grown = now - height.current;
    if (height.current && grown > 1 && canAnimate(node)) node.animate([{ transform: `translateY(${grown}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
    height.current = Math.max(now, height.current);
    node.style.minHeight = `${height.current}px`;
  }, [toast.message, toast.action, toast.busy]);

  const seconds = shown?.run === toast.run ? shown.seconds : Math.ceil((toast.durationMs ?? 0) / 1000);
  const showCountdown = toast.countdown && toast.durationMs !== null;
  const style = toneStyle[toast.tone];
  const action = toast.action;

  return (
    <div
      ref={(node) => {
        root.current = node;
        register(toast.id, node);
      }}
      data-toast=""
      tabIndex={-1}
      data-paused={paused ? '' : undefined}
      onPointerMove={(e) => {
        if (pointerOver || e.pointerType === 'touch') return;
        if (e.movementX === 0 && e.movementY === 0) return; // the browser's "moves" after a layout change
        setPointerOver(true);
      }}
      onPointerLeave={() => setPointerOver(false)}
      onPointerCancel={() => setPointerOver(false)}
      onFocus={(e) => setKeyboardInside(isKeyboardFocus(e.target))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setKeyboardInside(false);
      }}
      // Narrow phones (under 360 px): the action (and the seconds) go on a second line under the
      // text, so the text keeps the width it needs.
      className={cn(
        'pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-md border bg-surface px-4 py-3 text-body-md text-on-surface shadow-overlay',
        'max-[22.5rem]:grid max-[22.5rem]:grid-cols-[auto_1fr_auto] max-[22.5rem]:gap-y-2',
        'animate-[toast-in_var(--motion-enter)_var(--ease-enter)]',
        style.border,
      )}
    >
      <span className="flex size-5 shrink-0 items-center justify-center">{toast.busy ? <Spinner className="text-primary" /> : <Icon name={style.icon} size={20} className={style.iconColor} />}</span>
      <p key={toast.tone === 'error' ? 'error' : 'text'} role={toast.tone === 'error' ? 'alert' : undefined} className="flex-1 [overflow-wrap:anywhere] max-[22.5rem]:col-start-2 max-[22.5rem]:row-start-1">
        {toast.message}
      </p>
      {showCountdown && reducedMotion && (
        // The time left as text; not announced every second (the message says what is happening).
        <span
          aria-hidden="true"
          data-testid="toast-seconds"
          className="shrink-0 text-label-md text-on-surface-variant tabular-nums max-[22.5rem]:col-start-3 max-[22.5rem]:row-start-2"
        >
          {secondsLabel(seconds)}
        </span>
      )}
      {action && (
        <button
          type="button"
          onClick={() => {
            action.onClick();
            if (!action.keepOpen) onDismiss(toast.id, 'action');
          }}
          className={
            cn(
              action.icon
                ? buttonClass({ size: 'sm', className: 'shrink-0' })
                : 'shrink-0 rounded-sm px-2 py-1 text-label-lg text-primary hover:bg-surface-container',
              'max-[22.5rem]:col-start-2 max-[22.5rem]:row-start-2 max-[22.5rem]:justify-self-start',
            )
          }
        >
          {action.icon && <Icon name={action.icon} size={18} />}
          {action.label}
        </button>
      )}
      <button
        ref={closeButton}
        type="button"
        // Before its time ran out: go ahead now, and the toast stays to say how it ends.
        onClick={() => (toast.onExpire ? onExpire(toast.id) : onDismiss(toast.id, 'dismissed'))}
        disabled={!toast.closable}
        aria-label={dismissLabel}
        className="shrink-0 rounded-sm p-1 text-on-surface-variant hover:text-on-surface disabled:invisible max-[22.5rem]:col-start-3 max-[22.5rem]:row-start-1"
      >
        <Icon name="close" size={18} />
      </button>
      {toast.bar && (
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0">
          {toast.bar}
        </div>
      )}
      {showCountdown && !reducedMotion && (
        <span
          key={toast.run}
          ref={bar}
          aria-hidden="true"
          data-testid="toast-countdown"
          className="toast-countdown absolute inset-x-0 bottom-0 h-1 bg-primary"
        />
      )}
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}

/** Not over an open dialog (it would be behind it), and on phones, which show one toast, not in the place of an Undo. */
const fits = () =>
  !document.querySelector('dialog:modal') && !(window.matchMedia?.('(width < 40rem)').matches && document.querySelector('.toast-countdown, [data-testid="toast-seconds"]'));

/** Runs `tell` now, or as soon as a toast can be seen. Returns how to stop waiting. */
export function whenToastFits(tell: () => void): () => void {
  if (fits()) {
    tell();
    return () => {};
  }
  const timer = setInterval(() => {
    if (!fits()) return;
    clearInterval(timer);
    tell();
  }, 1000);
  return () => clearInterval(timer);
}
