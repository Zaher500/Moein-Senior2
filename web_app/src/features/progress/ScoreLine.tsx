import { useId, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { buttonClass } from '../../shared/ui/Button';
import type { ScorePoint } from './api';

const LEVELS = [100, 50, 0];

/**
 * The scores as one line, oldest first: from the right in Arabic. The chosen score is written above it: touching or
 * pointing anywhere chooses the nearest one, and so do the arrow keys (a hidden slider). Screen readers also get all
 * of them as a list.
 */
export function ScoreLine({ points }: { points: ScorePoint[] }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const last = points.length - 1;
  const found = points.findIndex((point) => point.attempt_id === chosen);
  const index = found < 0 ? last : found;
  const point = points[index];
  /** Close together, a ring around each would cut the line into dashes. */
  const crowded = points.length > 10;
  const x = (i: number) => (i / last) * 100;
  const y = (percentage: number) => 100 - Math.min(100, Math.max(0, percentage));
  const say = ({ percentage, title, submitted_at }: ScorePoint) => `${Math.round(percentage)}%، ${title}، ${formatLongDate(submitted_at, i18n.language)}`.replaceAll('،', i18n.language === 'ar' ? '،' : ',');

  const choose = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.parentElement!.getBoundingClientRect();
    const share = (event.clientX - left) / width;
    const nearest = Math.round((getComputedStyle(event.currentTarget).direction === 'rtl' ? 1 - share : share) * last);
    setChosen(points[Math.min(last, Math.max(0, nearest))].attempt_id);
  };
  return (
    <div className="flex flex-col gap-4">
      <div aria-hidden="true" className="flex min-h-18 items-center gap-4 sm:min-h-14">
        <span dir="ltr" className="min-w-16 sm:min-w-21 font-headline text-headline-md text-on-surface sm:text-headline-lg">
          {Math.round(point.percentage)}%
        </span>
        <div className="min-w-0 flex-1">
          <p dir={dirOf(point.title)} className="line-clamp-2 text-body-md sm:line-clamp-1 text-on-surface [overflow-wrap:anywhere] text-align-match-parent">
            {point.title}
          </p>
          <p className="text-body-sm text-on-surface-variant">{formatLongDate(point.submitted_at, i18n.language)}</p>
        </div>
      </div>
      <div className="focus-ring-within flex gap-3 rounded-sm">
        <input
          type="range"
          id={id}
          className="sr-only"
          aria-label={t('myProgress.scores.choose')}
          min={0}
          max={last}
          value={index}
          aria-valuetext={say(point)}
          onChange={(event) => setChosen(points[Number(event.target.value)].attempt_id)}
        />
        <div aria-hidden="true" dir="ltr" className="flex h-40 w-8 shrink-0 flex-col justify-between text-end text-label-md text-on-surface-variant sm:h-52">
          {LEVELS.map((level) => (
            <span key={level} className="-my-2">
              {level}%
            </span>
          ))}
        </div>
        <div aria-hidden="true" className="min-w-0 flex-1 px-2">
          <div className="relative h-40 sm:h-52">
            {LEVELS.map((level) => (
              <span key={level} className="absolute inset-x-0 border-t border-outline-variant" style={{ top: `${100 - level}%` }} />
            ))}
            <span className="absolute inset-y-0 w-px bg-outline" style={{ insetInlineStart: `${x(index)}%` }} />
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible rtl:-scale-x-100">
              <polyline points={points.map(({ percentage }, i) => `${x(i)},${y(percentage)}`).join(' ')} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stroke-primary" />
            </svg>
            {points.map(({ attempt_id, percentage }, i) => (
              <span
                key={attempt_id}
                data-point={attempt_id}
                className={cn('absolute -translate-y-1/2 rounded-full bg-primary ring-surface ltr:-translate-x-1/2 rtl:translate-x-1/2', crowded ? 'size-1.5' : 'size-2 ring-2', i === index && (crowded ? 'scale-200 ring-1' : 'scale-150'))}
                style={{ insetInlineStart: `${x(i)}%`, top: `${y(percentage)}%` }}
              />
            ))}
            {/* A little more than the line, so that its ends are easy to touch. Up and down still scrolls the page. */}
            <div data-chart="" className="absolute -inset-2 cursor-pointer touch-pan-y" onPointerDown={choose} onPointerMove={choose} />
          </div>
          <div className="mt-3 flex justify-between gap-4 text-label-md text-on-surface-variant">
            {[points[0], points[last]].map((end) => (
              <span key={end.attempt_id}>{formatLongDate(end.submitted_at, i18n.language)}</span>
            ))}
          </div>
        </div>
      </div>
      <Link to={`/quizzes/${point.quiz_id}/results/${point.attempt_id}`} aria-label={`${t('myProgress.scores.show')}: ${point.title}`} className={buttonClass({ variant: 'tonal', size: 'sm', className: 'min-h-11 self-start' })}>
        {t('myProgress.scores.show')}
      </Link>
      <ol aria-label={t('myProgress.scores.all')} className="sr-only">
        {points.map((other) => (
          <li key={other.attempt_id}>{say(other)}</li>
        ))}
      </ol>
    </div>
  );
}
