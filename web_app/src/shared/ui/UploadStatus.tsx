import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { useUpload, type UploadProgress, type UploadView } from '../lib/uploadProgress';
import { Icon } from './Icon';
import { ProgressBar } from './ProgressBar';
import type { ToastAction, useToast } from './Toast';

const DONE = { iconColor: 'text-success' } as const;

interface UploadLineProps {
  progress: UploadProgress;
  /** What each step is called. */
  texts: Record<UploadView['stage'], string>;
  /** Accessible name of the bar. */
  label: string;
}

/** One line and the bar: the real percentage, then something that moves while the server checks, then a check mark. */
export function UploadLine({ progress, texts, label }: UploadLineProps) {
  const { stage, percent } = useUpload(progress);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      {/* Only the step is read out; the number is on the bar. */}
      <p className="flex justify-between gap-3 text-label-lg text-on-surface">
        <span aria-live="polite">
          <span key={stage} className={cn('flex items-center gap-1.5', stage !== 'sending' && 'content-enter')}>
            {stage === 'done' && <Icon name="checkCircle" size={20} className={cn('step-done -my-0.5', DONE.iconColor)} />}
            {texts[stage]}
          </span>
        </span>
        {stage === 'sending' && (
          <span aria-hidden="true" className="tabular-nums">
            {Math.round(percent)}%
          </span>
        )}
      </p>
      <ProgressBar label={label} value={stage === 'checking' ? undefined : percent} />
    </div>
  );
}

/** It stays for a moment after it is gone, to fade away in its place. */
export function useLeaving<T>(value: T | null): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  useEffect(() => {
    if (value !== null || last === null) return;
    const timer = setTimeout(setLast, 220, null);
    return () => clearTimeout(timer);
  }, [value, last]);
  return { shown: value ?? last, leaving: value === null };
}

/** Around what `useLeaving` keeps: not there any more for the keyboard and screen readers. */
export function Leaving({ leaving, className, children }: { leaving: boolean; className?: string; children: ReactNode }) {
  return (
    <div inert={leaving} aria-hidden={leaving || undefined} className={cn('transition-opacity duration-(--motion-state)', leaving && 'opacity-0', className)}>
      {children}
    </div>
  );
}

function ToastBar({ progress }: { progress: UploadProgress }) {
  const { stage, percent } = useUpload(progress);
  return <ProgressBar label="" value={stage === 'checking' ? undefined : percent} height="h-1" className="rounded-none" />;
}

/** The window was closed: a toast shows the same upload. Returns how to take it away. */
export function showUploadToast(toast: ReturnType<typeof useToast>, progress: UploadProgress, texts: { sending: string; checking: string }, action: ToastAction): () => void {
  const text = () => (progress.get().stage === 'sending' ? texts.sending : texts.checking);
  let message = text();
  const id = toast.show({ message, busy: true, durationMs: null, action, bar: <ToastBar progress={progress} /> });
  const stop = progress.subscribe(() => {
    if (message === text()) return;
    message = text();
    toast.update(id, { message });
  });
  return () => {
    stop();
    toast.dismiss(id, 'cleared');
  };
}
