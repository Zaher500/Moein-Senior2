import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Icon, type IconName } from './Icon';

type Tone = 'error' | 'success' | 'info' | 'warning';

const tones: Record<Tone, { className: string; icon: IconName }> = {
  error: { className: 'border-error bg-error-container text-on-error-container', icon: 'error' },
  success: { className: 'border-success bg-success-container text-on-success-container', icon: 'checkCircle' },
  info: { className: 'border-primary bg-primary-container text-on-primary-container', icon: 'info' },
  warning: { className: 'border-warning bg-warning-container text-on-warning-container', icon: 'warning' },
};

interface BannerProps {
  tone: Tone;
  children: ReactNode;
  /** Optional button or link shown after the message. */
  action?: ReactNode;
  className?: string;
}

/** Inline message. Errors use role="alert" (announced at once); others use role="status". */
export function Banner({ tone, children, action, className }: BannerProps) {
  const { className: toneClass, icon } = tones[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-md border px-4 py-3 text-body-md', toneClass, className)}
    >
      <Icon name={icon} size={20} className="mt-0.5" />
      <div className="flex-1">{children}</div>
      {action}
    </div>
  );
}
