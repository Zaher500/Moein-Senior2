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

/**
 * Inline message. Errors use role="alert" (announced at once); others use role="status". On narrow
 * phones (under 360 px) the action goes under the text, so the text keeps the width it needs.
 */
export function Banner({ tone, children, action, className }: BannerProps) {
  const { className: toneClass, icon } = tones[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-md border px-4 py-3 text-body-md max-[22.5rem]:flex-wrap', toneClass, className)}
    >
      <Icon name={icon} size={20} className="mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
      {/* Under the text on narrow phones, lined up with it (past the icon and the gap). */}
      {action && <div className="flex shrink-0 max-[22.5rem]:basis-full max-[22.5rem]:ps-7.5">{action}</div>}
    </div>
  );
}
