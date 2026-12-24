import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';

type MarkdownView = ComponentType<{ markdown: string }>;
/** The loaded code, used directly: a lazy component suspends once even when its code is already here. */
let loaded: MarkdownView | null = null;
const loadMarkdown = () =>
  import('../../shared/ui/Markdown').then((module) => {
    loaded = module.default;
    return module;
  });
/** If the code cannot be loaded (offline, a new release), the answer is still readable as plain text. */
const LazyMarkdown: MarkdownView = lazy(() => loadMarkdown().catch(() => ({ default: PlainText })));
/** Fetched when the page opens, so the first answer does not wait for it. */
export const preloadMarkdown = () => void loadMarkdown().catch(() => {});

function PlainText({ markdown }: { markdown: string }) {
  return (
    <p dir="auto" className="text-body-lg whitespace-pre-wrap text-on-surface [overflow-wrap:anywhere]">
      {markdown}
    </p>
  );
}

interface AnswerViewProps {
  text: string;
  /** More text is still coming: marked busy, and it cannot be copied yet. Answers arrive whole today. */
  growing?: boolean;
  /** It arrived in a conversation that is on screen: if the code is still loading, only this answer waits for it. */
  arrived?: boolean;
}

/** The text of one answer, and "Copy". */
export function AnswerView({ text, growing = false, arrived = false }: AnswerViewProps) {
  // Chosen once: a change of component would draw the answer again.
  const [Markdown] = useState<MarkdownView>(() => loaded ?? LazyMarkdown);
  const markdown = <Markdown markdown={text} />;
  return (
    <div aria-busy={growing || undefined} className="flex flex-col gap-2">
      {arrived ? <Suspense fallback={<TextSkeleton />}>{markdown}</Suspense> : markdown}
      {!growing && <CopyButton text={text} />}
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

const COPIED_MS = 2000;

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.show({ tone: 'error', message: t('assistant.answer.copyFailed') });
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  };

  return (
    <>
      <button
        type="button"
        aria-label={copied ? t('assistant.answer.copied') : t('assistant.answer.copyLabel')}
        onClick={() => void copy()}
        className="-ms-2 inline-flex items-center gap-1.5 self-start rounded-sm px-2 py-1.5 text-label-md text-on-surface-variant transition-[background-color,color,transform] duration-(--motion-state) hover:bg-surface-container hover:text-on-surface motion-safe:active:scale-[0.96]"
      >
        <Icon key={String(copied)} name={copied ? 'check' : 'contentCopy'} size={16} className={copied ? 'step-done text-primary' : undefined} />
        {copied ? t('assistant.answer.copied') : t('assistant.answer.copy')}
      </button>
      <span role="status" className="sr-only">
        {copied ? t('assistant.answer.copied') : ''}
      </span>
    </>
  );
}
