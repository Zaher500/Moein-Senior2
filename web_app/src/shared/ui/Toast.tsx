import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Icon, type IconName } from './Icon';

type ToastTone = 'success' | 'error' | 'info';

/**
 * Why a toast closed: its time ran out, the user closed it (X), the user clicked its action,
 * a newer toast pushed it out (at most 3 are shown), or code closed it (dismiss with 'cleared').
 */
export type ToastCloseReason = 'expired' | 'dismissed' | 'action' | 'replaced' | 'cleared';

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  /** One optional button, e.g. "Log in". Clicking it also closes the toast. */
  action?: { label: string; onClick: () => void };
  /** Auto-close delay. Default 5 s, or 8 s for errors and toasts with an action. */
  durationMs?: number;
  /** Called once when the toast closes, with the reason. */
  onClose?: (reason: ToastCloseReason) => void;
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastOptions['action'];
  durationMs: number;
  onClose?: ToastOptions['onClose'];
}

interface ToastApi {
  show: (options: ToastOptions) => number;
  /** Closes a toast; does nothing if it is already gone. */
  dismiss: (id: number, reason?: ToastCloseReason) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const MAX_VISIBLE = 3;

const toneStyle: Record<ToastTone, { border: string; icon: IconName; iconColor: string }> = {
  success: { border: 'border-success', icon: 'checkCircle', iconColor: 'text-success' },
  error: { border: 'border-error', icon: 'error', iconColor: 'text-error' },
  info: { border: 'border-outline', icon: 'info', iconColor: 'text-primary' },
};

export function ToastProvider({ children, dismissLabel }: { children: ReactNode; dismissLabel: string }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // The list also lives in a ref, so onClose runs outside React's state updaters (exactly once).
  const list = useRef<ToastItem[]>([]);
  const nextId = useRef(1);

  const setList = (next: ToastItem[]) => {
    list.current = next;
    setToasts(next);
  };

  const dismiss = useCallback((id: number, reason: ToastCloseReason = 'dismissed') => {
    const item = list.current.find((t) => t.id === id);
    if (!item) return;
    setList(list.current.filter((t) => t !== item));
    item.onClose?.(reason);
  }, []);

  const show = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    const tone = options.tone ?? 'info';
    const durationMs = options.durationMs ?? (tone === 'error' || options.action ? 8000 : 5000);
    const next = [...list.current, { id, message: options.message, tone, action: options.action, durationMs, onClose: options.onClose }];
    const pushedOut = next.slice(0, -MAX_VISIBLE);
    setList(next.slice(-MAX_VISIBLE));
    for (const item of pushedOut) item.onClose?.('replaced');
    return id;
  }, []);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  const render = (list: ToastItem[]) =>
    list.map((t) => <ToastView key={t.id} toast={t} onDismiss={dismiss} dismissLabel={dismissLabel} />);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Live regions exist from the start so screen readers notice new toasts. */}
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:inset-x-auto sm:end-4 sm:w-96">
        <div aria-live="polite" className="flex flex-col gap-2">
          {render(toasts.filter((t) => t.tone !== 'error'))}
        </div>
        <div aria-live="assertive" className="flex flex-col gap-2">
          {render(toasts.filter((t) => t.tone === 'error'))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({
  toast,
  onDismiss,
  dismissLabel,
}: {
  toast: ToastItem;
  onDismiss: (id: number, reason: ToastCloseReason) => void;
  dismissLabel: string;
}) {
  // Pause while hovered or focused, so the action stays reachable (WCAG 2.2.1).
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id, 'expired'), toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [paused, toast.id, toast.durationMs, onDismiss]);

  const style = toneStyle[toast.tone];
  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
      }}
      className={cn(
        'pointer-events-auto flex items-center gap-3 rounded-md border bg-surface px-4 py-3 text-body-md text-on-surface shadow-overlay',
        'animate-[toast-in_var(--motion-enter)_var(--ease-enter)]',
        style.border,
      )}
    >
      <Icon name={style.icon} size={20} className={style.iconColor} />
      <p className="flex-1">{toast.message}</p>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss(toast.id, 'action');
          }}
          className="rounded-sm px-2 py-1 text-label-lg text-primary hover:bg-surface-container"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(toast.id, 'dismissed')}
        aria-label={dismissLabel}
        className="rounded-sm p-1 text-on-surface-variant hover:text-on-surface"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
