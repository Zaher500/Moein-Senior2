import { useTranslation } from 'react-i18next';
import { useNow } from '../../shared/lib/useNow';
import { avatarOnPhones, MoeinAvatar } from './MoeinAvatar';
import type { SendPhase } from './sendStore';
import { clock } from './text';

const LONG_AFTER_S = 10;
const STILL_AFTER_S = 30;

/**
 * The answer is being prepared: the mark breathes, and the time is the real time since the send.
 * The mark sits exactly where the answer's will be (Thread.tsx), so only the text changes.
 * There is no progress to show (the backend reports none) and no way to stop it, so neither is shown.
 */
export function WaitingAnswer({ sentAt, phase }: { sentAt: number; phase: SendPhase }) {
  const { t } = useTranslation();
  const now = useNow(1000);
  const seconds = Math.max(0, Math.floor((now - sentAt) / 1000));
  const checking = phase === 'checking';
  const title = t(checking ? 'assistant.waiting.checking' : 'assistant.waiting.title');
  const lastWord = title.lastIndexOf(' ') + 1;
  const detail = checking || seconds < LONG_AFTER_S ? null : t(seconds < STILL_AFTER_S ? 'assistant.waiting.long' : 'assistant.waiting.still');
  return (
    <div className="waiting-enter flex items-start gap-2 sm:gap-3">
      <MoeinAvatar breathing className={avatarOnPhones} />
      <div className="min-w-0 sm:pt-1">
        <p role="status" className="flex flex-col text-body-lg text-on-surface">
          <span>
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
      {seconds >= LONG_AFTER_S && (
        <span aria-hidden="true" dir="ltr" data-testid="elapsed" className="content-enter ms-auto pt-1 text-label-lg sm:pt-2 text-on-surface-variant tabular-nums">
          {clock(seconds)}
        </span>
      )}
    </div>
  );
}
