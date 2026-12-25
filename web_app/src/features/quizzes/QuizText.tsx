import { Fragment, type ReactNode } from 'react';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';

/** Code between backticks, one or three. */
const CODE = /```(?:\w*\n)?([\s\S]+?)```|`([^`\n]+)`/g;
/** A name whose signs belong to it (C++, C#, main(), a[0]): in Arabic text they would jump to its other side. */
const SIGNED = /[A-Za-z_][\w.]*(?:\+\+|--|#|\([^()\s]*\)|\[[^[\]\s]*\])+/g;

/** English words, numbers and signs in a row, on one line. */
const LATIN = /[!-~≤≥≠](?:[ -~≤≥≠]*[!-~≤≥≠])?/g;
const COMPARES = /[<>=≤≥≠]/;

/**
 * The part of such a row that must be read as one, left to right: around a comparison or an arrow (>=, ->, x != 5)
 * Arabic text would turn the signs over and swap the sides. What belongs to the sentence (its full stop, a bracket
 * that opens or closes elsewhere) stays outside.
 */
function expression(row: string): [start: number, end: number] | null {
  if (!COMPARES.test(row)) return null;
  let [start, end] = [0, row.length];
  const count = (sign: string) => row.slice(start, end).split(sign).length - 1;
  for (;;) {
    const [first, last] = [row[start], row[end - 1]];
    if (/[.,:;!?]/.test(last) || (last === ')' && count(')') > count('(')) || (last === '"' && count('"') % 2)) end -= 1;
    else if (/[.,:;]/.test(first) || (first === '(' && count('(') > count(')')) || (first === '"' && count('"') % 2)) start += 1;
    else if (row[start] === ' ') start += 1;
    else if (row[end - 1] === ' ') end -= 1;
    else return start < end ? [start, end] : null;
  }
}

function pieces(text: string, pattern: RegExp, render: (match: RegExpMatchArray) => ReactNode, plain: (part: string) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > end) out.push(plain(text.slice(end, match.index)));
    out.push(render(match));
    end = match.index + match[0].length;
  }
  if (end < text.length) out.push(plain(text.slice(end)));
  return out;
}

const leftToRight = (text: string, key?: number) => (
  <bdi key={key} dir="ltr">
    {text}
  </bdi>
);
const withNames = (text: string) => pieces(text, SIGNED, (match) => leftToRight(match[0], match.index), (part) => part);

function withSigns(text: string) {
  return pieces(
    text,
    LATIN,
    (match) => {
      const range = expression(match[0]);
      if (!range) return <Fragment key={match.index}>{withNames(match[0])}</Fragment>;
      return (
        <Fragment key={match.index}>
          {match[0].slice(0, range[0])}
          {leftToRight(match[0].slice(...range))}
          {match[0].slice(range[1])}
        </Fragment>
      );
    },
    (part) => part,
  );
}

/**
 * A text of the quiz (question, option, explanation): plain text with its own direction, line breaks
 * kept, and code between backticks drawn as code. As wide as its longest line: short, it sits where the
 * page starts; wrapped, its lines start on its own side (English left, also in the Arabic page).
 */
export function QuizText({ children, className }: { children: string; className?: string }) {
  return (
    <span dir={dirOf(children)} className={cn('block w-fit max-w-full min-w-0 whitespace-pre-line text-start [overflow-wrap:anywhere]', className)}>
      {pieces(
        children,
        CODE,
        (match) =>
          match[1] === undefined ? (
            <code key={match.index} dir="ltr" className="rounded-sm bg-surface-container px-1 text-[0.9em]">
              {match[2]}
            </code>
          ) : (
            <code key={match.index} dir="ltr" className="my-2 block overflow-x-auto rounded-sm bg-surface-container p-3 text-start text-body-md whitespace-pre">
              {match[1].trim()}
            </code>
          ),
        (part) => <span key={part}>{withSigns(part)}</span>,
      )}
    </span>
  );
}
