import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { formatTime } from '../../i18n/formatDate';
import { useErrorText } from '../../i18n/useErrorText';
import { cn } from '../../shared/lib/cn';
import { useNow } from '../../shared/lib/useNow';
import { Icon } from '../../shared/ui/Icon';
import type { Refusal, RefusalReason } from './sendStore';
import { clock, COUNTER_FROM, MAX_QUESTION, questionLength } from './text';

interface ComposerProps {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  /** Why the text cannot be sent now (an answer is on its way…); shown once something is typed. */
  blockedReason: string | null;
  /** False while the conversation loads: its next question can be typed already, not sent. */
  ready: boolean;
  /** Above the box: why the last question was not sent, and when it can be. */
  refusal?: Refusal;
  boxRef: Ref<HTMLTextAreaElement>;
  ref?: Ref<HTMLDivElement>;
}

/** Phones and tablets: Enter makes a new line (there is no Shift+Enter), and the button sends. */
export const isTouch = () => typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

const TICK_MS = 250;
/** The clock is read in steps, so it can be one step behind. */
const secondsUntil = (until: number, now: number) => Math.max(1, Math.ceil((until - now - TICK_MS) / 1000));

const refusalText = {
  busy: 'assistant.refused.busy',
  rate: 'assistant.refused.rate',
  quota: 'assistant.refused.quota',
  files: 'assistant.refused.files',
  gone: 'assistant.refused.gone',
} as const satisfies Record<RefusalReason, string>;

/** Why the question came back. With a time: a countdown, or for the daily limit the time it ends. */
function Notice({ refusal, secondsLeft }: { refusal: Refusal; secondsLeft: number }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  // Read out once, with the time it started from: not again every second.
  const [first] = useState(secondsLeft);
  const { why, until } = refusal;
  const text = (seconds: number) => {
    if (typeof why !== 'string') return errorText(why);
    if (until === undefined) return t(refusalText[why]);
    if (why === 'quota') return t('assistant.refused.quotaUntil', { time: formatTime(until, i18n.language) });
    if (why === 'rate') return t('assistant.refused.rateFor', { time: clock(seconds) });
    return t('assistant.refused.busyFor', { time: clock(seconds) });
  };
  return (
    <p role="alert" id="composer-notice" className="item-enter mb-2 flex items-start gap-2.5 rounded-md border border-warning bg-warning-container px-4 py-2.5 text-body-md text-on-warning-container">
      <Icon name="warning" size={20} className="mt-0.5" />
      {until === undefined || why === 'quota' ? (
        text(0)
      ) : (
        <>
          <span aria-hidden="true" className="tabular-nums">
            {text(secondsLeft)}
          </span>
          <span className="sr-only">{text(first)}</span>
        </>
      )}
    </p>
  );
}

/** The question box. The text is never cut: when it is too long, it says why it cannot be sent. */
export function Composer({ value, onChange, onSend, blockedReason, ready, refusal, boxRef, ref }: ComposerProps) {
  const { t } = useTranslation();
  const length = questionLength(value);
  const over = length - MAX_QUESTION;
  const until = refusal?.until;
  const now = useNow(TICK_MS, until !== undefined);
  const mustWait = until !== undefined && now < until;
  const canSend = ready && length > 0 && over <= 0 && !blockedReason && !mustWait;
  const hint = over > 0 ? t('assistant.composer.tooLong') : length > 0 ? blockedReason : null;

  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(boxRef, () => box.current!, []);
  // Grows with the text (up to max-h, then it scrolls).
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);

  const send = () => {
    if (canSend) onSend();
  };
  const composing = useRef(false);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || isTouch()) return;
    // Enter that confirms a word in an input method (IME) is not "send".
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    send();
  };

  return (
    <div ref={ref} data-composer="" className="composer sticky bottom-0 z-10 -mx-4 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-6">
      {refusal && (until === undefined || mustWait) && <Notice key={until} refusal={refusal} secondsLeft={mustWait ? secondsUntil(until, now) : 0} />}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex items-end gap-2 rounded-lg border border-outline bg-surface p-2 shadow-overlay transition-colors duration-(--motion-state) focus-within:border-primary"
      >
        <textarea
          ref={box}
          rows={1}
          // An empty box follows the page, so the placeholder is on the right side in Arabic.
          dir={value ? 'auto' : undefined}
          value={value}
          aria-label={t('assistant.composer.label')}
          aria-describedby="composer-hint"
          aria-invalid={over > 0 || undefined}
          placeholder={t('assistant.composer.placeholder')}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          onKeyDown={onKeyDown}
          className="max-h-44 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-body-lg text-on-surface outline-none placeholder:text-on-surface-variant"
        />
        {/* aria-disabled, not disabled: keyboard focus stays on it after sending. */}
        <button
          type="submit"
          aria-label={t('assistant.composer.send')}
          aria-disabled={!canSend}
          aria-describedby="composer-notice composer-hint"
          className={cn(
            'inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-[background-color,color,transform] duration-(--motion-state)',
            canSend ? 'bg-primary text-on-primary hover:opacity-90 motion-safe:active:scale-[0.96]' : 'cursor-not-allowed bg-surface-container text-on-surface-variant',
          )}
        >
          <Icon name="send" size={22} />
        </button>
      </form>
      <div className={cn('flex items-start justify-between gap-4 px-2', (hint || length >= COUNTER_FROM) && 'pt-1.5')}>
        <p id="composer-hint" role="status" className={cn('text-body-sm', over > 0 ? 'text-error' : 'text-on-surface-variant')}>
          {hint}
        </p>
        {length >= COUNTER_FROM && (
          <span className={cn('shrink-0 text-body-sm tabular-nums', over > 0 ? 'text-error' : 'text-on-surface-variant')}>
            {t('assistant.composer.count', { count: length, max: MAX_QUESTION })}
          </span>
        )}
      </div>
    </div>
  );
}
