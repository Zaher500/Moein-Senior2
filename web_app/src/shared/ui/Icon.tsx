import { cn } from '../lib/cn';
import { iconPaths, type IconName } from './iconPaths';

// Icons that point along the reading direction: mirrored in RTL by default.
const DIRECTIONAL: ReadonlySet<IconName> = new Set<IconName>(['arrowBack', 'arrowForward', 'chevronLeft', 'chevronRight', 'logout', 'send', 'undo']);

interface IconProps {
  name: IconName;
  size?: number;
  /** Mirror in RTL. Defaults to true for directional icons (arrows, logout, undo). */
  mirrorInRtl?: boolean;
  /** Give a label only when the icon carries meaning on its own; otherwise it is hidden from screen readers. */
  label?: string;
  className?: string;
}

export function Icon({ name, size = 20, mirrorInRtl = DIRECTIONAL.has(name), label, className }: IconProps) {
  return (
    <svg
      viewBox="0 -960 960 960"
      width={size}
      height={size}
      fill="currentColor"
      focusable="false"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('shrink-0', mirrorInRtl && 'rtl:-scale-x-100', className)}
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

export type { IconName };
