import { useLayoutEffect, useRef } from 'react';
import { canAnimate, EASE_ENTER } from '../../shared/lib/motion';

const RADIUS = 52;
const LENGTH = 2 * Math.PI * RADIUS;
const DRAW_MS = 700;

/** The score as a ring, always in the brand colour: it neither cheers nor blames. `draw`: it fills once. */
export function ScoreRing({ percentage, draw }: { percentage: number; draw: boolean }) {
  const arc = useRef<SVGCircleElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const share = Math.min(100, Math.max(0, percentage)) / 100;
  useLayoutEffect(() => {
    if (!draw || !canAnimate(text.current)) return;
    arc.current?.animate([{ strokeDashoffset: LENGTH }, { strokeDashoffset: LENGTH * (1 - share) }], { duration: DRAW_MS, easing: EASE_ENTER });
    text.current.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: DRAW_MS / 2, delay: 100, easing: EASE_ENTER, fill: 'backwards' });
  }, [draw, share]);
  return (
    <div aria-hidden="true" className="relative size-32 shrink-0 sm:size-36">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90 rtl:-scale-y-100">
        <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="9" className="stroke-surface-container-high" />
        {share > 0 && (
          <circle ref={arc} cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="9" strokeLinecap="round" strokeDasharray={LENGTH} strokeDashoffset={LENGTH * (1 - share)} className="stroke-primary" />
        )}
      </svg>
      <span ref={text} dir="ltr" className="absolute inset-0 flex items-center justify-center font-headline text-headline-lg text-on-surface">
        {Math.round(percentage)}%
      </span>
    </div>
  );
}
