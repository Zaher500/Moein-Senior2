import { cn } from '../lib/cn';
import { dirOf } from '../lib/textDirection';

/**
 * A name the user typed (course, lecture, username, email) on one line, cut with an ellipsis at
 * the name's own end. dir="auto" takes the direction from the name, so an English name in the
 * Arabic UI loses its last letters, not its first ("Lecture 01 - Fou…", not "…ture 01 -
 * Foundations"). text-align-match-parent keeps the side of the surrounding UI (right in Arabic,
 * left in English): only the cut follows the name.
 * Use it for every truncated user text (README, "User text").
 */
export function NameText({ children, className }: { children: string; className?: string }) {
  return (
    <span dir={dirOf(children)} className={cn('truncate-text text-align-match-parent', className)}>
      {children}
    </span>
  );
}
