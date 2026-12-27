import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '../../shared/lib/useNow';
import { cn } from '../../shared/lib/cn';
import { avatarOnPhones, MoeinAvatar } from './MoeinAvatar';
import type { ChatFile } from './files';
import { fileTiming, type SendPhase } from './sendStore';
import { clock } from './text';

const LONG_AFTER_S = 10;
const STILL_AFTER_S = 30;

/** A step stays readable this long, also when the next one comes at once. */
const STEP_AT_LEAST_MS = 700;

function useSteady(text: string): string {
  const [shown, setShown] = useState(text);
  const since = useRef(0);
  useEffect(() => {
    if (text === shown) return;
    const id = setTimeout(
      () => {
        since.current = Date.now();
        setShown(text);
      },
      Math.max(0, since.current + STEP_AT_LEAST_MS - Date.now()),
    );
    return () => clearTimeout(id);
  }, [text, shown]);
  return shown;
}

interface WaitingAnswerProps {
  sentAt: number;
  phase: SendPhase;
  files?: readonly ChatFile[];
  percent?: number;
  offline?: boolean;
}

/**
 * The answer is being prepared: the mark breathes, and the time is the real time since the send.
 * The mark sits exactly where the answer's will be (Thread.tsx), so only the text changes.
 * There is no progress to show (the backend reports none) and no way to stop it, so neither is shown.
 * With files, the same line first says what is happening to them; only an upload has a real percentage.
 */
export function WaitingAnswer({ sentAt, phase, files = [], percent = 0, offline = false }: WaitingAnswerProps) {
  const { t } = useTranslation();
  const now = useNow(1000);
  const seconds = Math.max(0, Math.floor((now - sentAt) / 1000));
  const checking = phase === 'checking';
  const own = files.filter((f) => !f.other);
  const uploading = phase === 'uploading' || (phase === 'creating' && own.length > 0);
  const count = own.length;
  // All of it was sent: the server checks it, for viruses too when that is on.
  const sent = uploading && !!own.find((f) => !f.id)?.maybe;
  const step = uploading
    ? count > 1
      ? t(sent ? 'assistant.waiting.scanningOf' : 'assistant.waiting.uploadingOf', { n: Math.min(count, own.filter((f) => f.id).length + 1), count })
      : t(sent ? 'assistant.waiting.scanning' : 'assistant.waiting.uploading')
    : phase === 'preparing'
      ? t(count > 1 ? 'assistant.waiting.preparingMany' : 'assistant.waiting.preparing')
      : t(checking ? 'assistant.waiting.checking' : 'assistant.waiting.title');
  const title = useSteady(step);
  const lastWord = title.lastIndexOf(' ') + 1;
  const detail =
    phase === 'preparing'
      ? offline
        ? t('assistant.waiting.offline')
        : now - sentAt >= fileTiming.slowAfterMs
          ? t('assistant.waiting.slowFile')
          : null
      : checking || (uploading && !sent) || seconds < LONG_AFTER_S
        ? null
        : sent
          ? t('assistant.waiting.longScan')
          : t(seconds < STILL_AFTER_S ? 'assistant.waiting.long' : 'assistant.waiting.still');
  const progress = uploading ? (seconds >= 1 && percent < 100 && !sent ? `${percent}%` : null) : seconds >= LONG_AFTER_S ? clock(seconds) : null;
  return (
    <div className="waiting-enter flex items-start gap-2 sm:gap-3">
      <MoeinAvatar breathing className={avatarOnPhones} />
      <div className="min-w-0 sm:pt-1">
        {/* Not atomic: a new line is read alone, not the first one with it again. */}
        <p role="status" aria-atomic="false" className="flex flex-col text-body-lg text-on-surface">
          <span key={title} className={cn(files.length > 0 && 'answer-arrive')}>
            {title.slice(0, lastWord)}
            {/* On a small phone the line can wrap: the dots stay beside the last word. */}
            <span className="whitespace-nowrap">
              {title.slice(lastWord)}
              <span aria-hidden="true" className="waiting-dots ms-1.5 inline-flex gap-1 align-middle">
                <i />
                <i />
                <i />
              </span>
            </span>
          </span>
          {detail && <span className="content-enter text-body-md text-on-surface-variant">{detail}</span>}
        </p>
      </div>
      {progress && (
        <span aria-hidden="true" dir="ltr" data-testid="elapsed" className="content-enter ms-auto pt-1 text-label-lg sm:pt-2 text-on-surface-variant tabular-nums">
          {progress}
        </span>
      )}
    </div>
  );
}
