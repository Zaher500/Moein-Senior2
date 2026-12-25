import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { formatTime } from '../../i18n/formatDate';
import { useErrorText } from '../../i18n/useErrorText';
import { cn } from '../../shared/lib/cn';
import { useNow } from '../../shared/lib/useNow';
import { Icon } from '../../shared/ui/Icon';
import { ACCEPT, type ChatFile } from './files';
import { FileTray } from './FileTray';
import type { FileNote, LostFiles, Refusal, RefusalReason } from './sendStore';
import { clock, COUNTER_FROM, isolate, MAX_QUESTION, questionLength, shorten } from './text';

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
  /** The files of the next question. */
  files: readonly ChatFile[];
  notes: readonly FileNote[];
  lost?: LostFiles;
  onFiles: (files: File[]) => void;
  onRemoveFile: (key: string) => void;
  onDismissNotes: () => void;
  /** What is left of today's limit, when the backend has said it. */
  quota: { left: number; resetsAt: number } | null;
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
  gone: 'assistant.refused.gone',
} as const satisfies Record<Exclude<RefusalReason, 'uploads'>, string>;

/** Why the question came back. With a time: a countdown, or for the daily limit the time it ends. */
function Notice({ refusal, secondsLeft }: { refusal: Refusal; secondsLeft: number }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  // Read out once, with the time it started from: not again every second.
  const [first] = useState(secondsLeft);
  const { why, until } = refusal;
  const text = (seconds: number) => {
    if (typeof why !== 'string') return errorText(why);
    if (why === 'uploads') return t('assistant.refused.uploads', { time: formatTime(until ?? 0, i18n.language) });
    if (until === undefined) return t(refusalText[why]);
    if (why === 'quota') return t('assistant.refused.quotaUntil', { time: formatTime(until, i18n.language) });
    if (why === 'rate') return t('assistant.refused.rateFor', { time: clock(seconds) });
    return t('assistant.refused.busyFor', { time: clock(seconds) });
  };
  return (
    <p role="alert" id="composer-notice" className="item-enter mb-2 flex items-start gap-2.5 rounded-md border border-warning bg-warning-container px-4 py-2.5 text-body-md text-on-warning-container">
      <Icon name="warning" size={20} className="mt-0.5" />
      {until === undefined || why === 'quota' || why === 'uploads' ? (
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

/** A file name in a sentence. */
export const nameOf = (name: string) => isolate(shorten(name, 40));

/** Files that were not added, or that a reload has lost. It stays until the next change to the files. */
function FileNotice({ notes, lost, onChoose, onDismiss }: { notes: readonly FileNote[]; lost?: LostFiles; onChoose: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="item-enter mb-2 flex items-start gap-2.5 rounded-md border border-warning bg-warning-container py-2.5 ps-4 pe-2 text-body-md text-on-warning-container">
      <Icon name="warning" size={20} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 [overflow-wrap:anywhere]">
        {notes.map(({ name, why }, i) => (
          <p key={i}>{t(`assistant.files.notAdded.${why}`, { name: nameOf(name) })}</p>
        ))}
        {lost && (
          <>
            <p>{t(lost.maybe ? 'assistant.files.lostMaybe' : 'assistant.files.lost', { names: lost.names.map(nameOf).join(' · ') })}</p>
            <button type="button" onClick={onChoose} className="rounded-sm py-1 text-label-lg underline underline-offset-4 hover:no-underline">
              {t('assistant.files.choose')}
            </button>
          </>
        )}
      </div>
      <button type="button" aria-label={t('common.close')} onClick={onDismiss} className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm hover:opacity-70">
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

const LOW = 0.2;

/** The backend's own numbers, as a share. Quiet, until little is left. */
function QuotaLine({ left, resetsAt }: { left: number; resetsAt: number }) {
  const { t, i18n } = useTranslation();
  const low = left < LOW;
  const percent = left > 0 && left < 0.01 ? '<1%' : `${Math.floor(left * 100)}%`;
  return (
    <p data-testid="quota" className={cn('content-enter flex items-center gap-1.5 text-body-sm', low ? 'font-semibold text-on-surface' : 'text-on-surface-variant')}>
      {low && <Icon name="warning" size={16} />}
      <span>{t(low ? 'assistant.quota.low' : 'assistant.quota.left', { percent: isolate(percent), time: formatTime(resetsAt, i18n.language) })}</span>
    </p>
  );
}

const SIZES_ITSELF = typeof CSS !== 'undefined' && !!CSS.supports?.('field-sizing', 'content');

/** The question box. The text is never cut: when it is too long, it says why it cannot be sent. */
export function Composer({ value, onChange, onSend, blockedReason, ready, refusal, files, notes, lost, onFiles, onRemoveFile, onDismissNotes, quota, boxRef, ref }: ComposerProps) {
  const { t } = useTranslation();
  const length = questionLength(value);
  const over = length - MAX_QUESTION;
  const until = refusal?.until;
  const now = useNow(TICK_MS, until !== undefined);
  const mustWait = until !== undefined && now < until;
  const canSend = ready && length > 0 && over <= 0 && !blockedReason && !mustWait;
  const hint =
    over > 0
      ? t('assistant.composer.tooLong')
      : (length > 0 || files.length > 0) && blockedReason
        ? blockedReason
        : files.length > 0
          ? t('assistant.files.hint')
          : null;
  // The placeholder says it on screen; the button says it to a screen reader.
  const needsQuestion = files.length > 0 && length === 0;
  const picker = useRef<HTMLInputElement>(null);
  const choose = () => picker.current?.click();

  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(boxRef, () => box.current!, []);
  // Grows with the text (up to max-h, then it scrolls). Most browsers do it themselves (field-sizing);
  // by hand every letter lays out the whole conversation once more.
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || SIZES_ITSELF) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [value]);

  const remove = (key: string) => {
    onRemoveFile(key);
    box.current?.focus({ preventScroll: true }); // the button that had the focus is gone
  };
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
    <div ref={ref} data-composer="" className="composer sticky z-10 -mx-4 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-6">
      {refusal && (until === undefined || mustWait) && <Notice key={until} refusal={refusal} secondsLeft={mustWait ? secondsUntil(until, now) : 0} />}
      {(notes.length > 0 || lost) && <FileNotice key={notes.map((n) => n.name).join()} notes={notes} lost={lost} onChoose={choose} onDismiss={onDismissNotes} />}
      <FileTray files={files} onRemove={remove} />
      {/* Above the box: whatever comes and goes, the box's lower edge stays where it is (useThreadScroll.ts). */}
      <div className={cn('flex items-start justify-between gap-4 px-2', (hint || quota || length >= COUNTER_FROM) && 'pb-1.5')}>
        <p id="composer-hint" role="status" className={cn('text-body-sm', over > 0 ? 'text-error' : 'text-on-surface-variant')}>
          {hint}
        </p>
        {!hint && quota && !refusal && <QuotaLine {...quota} />}
        {length >= COUNTER_FROM && (
          <span className={cn('shrink-0 text-body-sm tabular-nums', over > 0 ? 'text-error' : 'text-on-surface-variant')}>
            {t('assistant.composer.count', { count: length, max: MAX_QUESTION })}
          </span>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="composer-box relative isolate flex items-end gap-2 border border-transparent p-2"
      >
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={ACCEPT}
          data-testid="file-picker"
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])]);
            event.target.value = ''; // the same file can be chosen again
          }}
        />
        <button
          type="button"
          aria-label={t('assistant.files.add')}
          title={t('assistant.files.add')}
          onClick={choose}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-on-surface-variant transition-[background-color,color,transform] duration-(--motion-state) hover:bg-surface-container hover:text-on-surface motion-safe:active:scale-[0.96]"
        >
          <Icon name="attachFile" size={22} />
        </button>
        <div className="composer-text flex min-w-0 flex-1">
          <textarea
            ref={box}
            rows={1}
            // An empty box follows the page, so the placeholder is on the right side in Arabic.
            dir={value ? 'auto' : undefined}
            value={value}
            aria-label={t('assistant.composer.label')}
            aria-describedby="composer-hint"
            aria-invalid={over > 0 || undefined}
            // On one line at 320 px too (smaller there): on two, the box would shrink at the first letter.
            placeholder={t(`assistant.composer.${files.length > 1 ? 'askFiles' : files.length ? 'askFile' : 'placeholder'}`)}
            onChange={(event) => onChange(event.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            onKeyDown={onKeyDown}
            className="field-sizing-content max-h-44 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-body-lg text-on-surface outline-none placeholder:text-on-surface-variant max-[22rem]:placeholder:text-[0.875rem]"
          />
        </div>
        {/* aria-disabled, not disabled: keyboard focus stays on it after sending. */}
        <button
          type="submit"
          aria-label={t('assistant.composer.send')}
          aria-disabled={!canSend}
          aria-describedby={cn('composer-notice', needsQuestion && 'composer-needs', 'composer-hint')}
          className={cn(
            'inline-flex size-11 shrink-0 items-center justify-center rounded-md transition-[background-color,color,transform] duration-(--motion-state)',
            canSend ? 'bg-primary text-on-primary hover:opacity-90 motion-safe:active:scale-[0.96]' : 'cursor-not-allowed bg-surface-container text-on-surface-variant',
          )}
        >
          <Icon name="send" size={22} />
        </button>
        {needsQuestion && (
          <span id="composer-needs" hidden>
            {t('assistant.composer.needQuestion')}
          </span>
        )}
      </form>
    </div>
  );
}
