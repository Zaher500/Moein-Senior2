import { lazy, Suspense, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Skeleton } from '../../shared/ui/Skeleton';
import type { AnswerTextProps } from './AnswerText';
import { CopyButton } from './CopyButton';

type AnswerText = ComponentType<AnswerTextProps>;
/** The loaded code, used directly: a lazy component suspends once even when its code is already here. */
let loaded: AnswerText | null = null;
const waiting = new Set<() => void>();
const loadAnswerText = async () => {
  try {
    loaded = (await import('./AnswerText')).default;
  } catch {
    // Offline, or a new release: the answer is still readable as plain text.
    loaded ??= PlainText;
  }
  waiting.forEach((tell) => tell());
  return { default: loaded };
};
const LazyAnswerText: AnswerText = lazy(loadAnswerText);
/** Fetched ahead, so an answer does not wait for it. */
export const preloadAnswerText = () => void loadAnswerText();

const subscribe = (tell: () => void) => {
  waiting.add(tell);
  return () => void waiting.delete(tell);
};
/**
 * Whether answers can be drawn at once. The page waits for this itself when it opens a conversation:
 * behind a Suspense fallback, React keeps the messages back for 300 ms even if the code is there after 10.
 */
export const useAnswerTextReady = () => useSyncExternalStore(subscribe, () => loaded !== null);

function PlainText({ text, growing }: AnswerTextProps) {
  return (
    <>
      <p dir="auto" className="text-body-lg whitespace-pre-wrap text-on-surface [overflow-wrap:anywhere]">
        {text}
      </p>
      {!growing && <CopyButton text={text} />}
    </>
  );
}

interface AnswerViewProps extends AnswerTextProps {
  /** It arrived in a conversation that is on screen: if the code is still loading, only this answer waits for it. */
  arrived?: boolean;
}

/** The text of one answer, where it comes from, and "Copy". */
export function AnswerView({ arrived = false, ...props }: AnswerViewProps) {
  // Chosen once: a change of component would draw the answer again.
  const [Text] = useState<AnswerText>(() => loaded ?? LazyAnswerText);
  const answer = <Text {...props} />;
  return (
    <div aria-busy={props.growing || undefined} className="flex flex-col gap-2">
      {arrived ? <Suspense fallback={<TextSkeleton />}>{answer}</Suspense> : answer}
    </div>
  );
}

function TextSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 pt-2">
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}
