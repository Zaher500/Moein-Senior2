import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { buttonClass } from './Button';
import { Icon, type IconName } from './Icon';

interface FileDropProps {
  label: string;
  /** What can be chosen: types and size. */
  hint: string;
  accept: string;
  file: File | null;
  onChoose: (file: File | null) => void;
  /** More than one file was dropped. */
  onSeveral: () => void;
  error?: string | null;
  disabled?: boolean;
}

const ICONS: Record<string, IconName> = { pdf: 'pictureAsPdf', pptx: 'slideshow', ...Object.fromEntries(['mp3', 'wav', 'm4a', 'ogg', 'opus', 'webm', 'flac'].map((ending) => [ending, 'graphicEq' as const])) };
const iconOf = (name: string) => ICONS[/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ''] ?? 'description';

// "محاضرة 3.mp3": after an Arabic word the number would change sides with the ending ("mp3.3").
const NUMBER_AND_ENDING = /^(.*\p{Script=Arabic}[^\p{L}]*?)(\p{Nd}[\p{Nd}.,_-]*\.[^.\s]+)$/u;
function FileName({ name }: { name: string }) {
  const [, start, end] = NUMBER_AND_ENDING.exec(name) ?? [];
  if (!end) return name;
  return (
    <>
      {start}
      <bdi dir="ltr">{end}</bdi>
    </>
  );
}

/** "340 kilobytes", "2.4 megabytes". */
function sizeText(bytes: number, language: string) {
  const small = bytes < 1024 * 1024;
  return new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-latn' : 'en', {
    style: 'unit',
    unit: small ? 'kilobyte' : 'megabyte',
    unitDisplay: language === 'ar' ? 'long' : 'short',
    maximumFractionDigits: small ? 0 : 1,
  }).format(small ? Math.max(1, bytes / 1024) : bytes / 1024 / 1024);
}

/**
 * Choosing one file, or dropping it. A drop zone around the visually hidden input (the native button
 * would say "Choose File" in the browser's language). Its words are hidden from the input's name, which
 * is the label; the chosen file is its description. Once there is a file it takes the zone's place, as
 * tall as it (it keeps the height the file needed: what is below does not jump when the file is refused), and
 * another one can still be dropped on it.
 */
export function FileDrop({ label, hint, accept, file, onChoose, onSeveral, error, disabled }: FileDropProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const zone = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  // Not getBoundingClientRect: a window that opens is still scaled.
  useLayoutEffect(() => {
    if (file && zone.current) zone.current.style.minHeight = getComputedStyle(zone.current).height;
  }, [file]);
  const describedBy = [file && `${id}-chosen`, error && `${id}-error`, `${id}-hint`].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-md text-on-surface">
        {label}
      </label>
      <div
        ref={zone}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(!disabled);
        }}
        onDragLeave={(e) => setOver(e.currentTarget.contains(e.relatedTarget as Node | null) && !disabled)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const { files } = e.dataTransfer;
          if (disabled) return;
          if (files.length > 1) onSeveral();
          else if (files[0]) onChoose(files[0]);
        }}
        className={cn(
          'focus-ring-within relative flex min-h-[7.6rem] rounded-md border border-primary transition-colors duration-(--motion-state) has-[input:disabled]:opacity-60',
          over ? 'bg-primary-container text-on-primary-container ring-2 ring-primary' : 'bg-surface-container-low text-on-surface',
          !file && !over && 'border-dashed',
        )}
      >
        <input
          ref={input}
          id={id}
          type="file"
          accept={accept}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = ''; // the same one can be chosen again
            if (chosen) onChoose(chosen);
          }}
          data-autofocus
          className="sr-only"
        />
        {file && !over ? (
          <div className="flex min-w-0 flex-1 items-center gap-3 p-4">
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-md bg-primary-container text-on-primary-container">
              <Icon name={iconOf(file.name)} size={26} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <p id={`${id}-chosen`} className="w-full text-body-md">
                <bdi className="line-clamp-2 font-medium [overflow-wrap:anywhere] text-align-match-parent">
                  <FileName name={file.name} />
                </bdi>{' '}
                <span className="text-body-sm text-on-surface-variant">{sizeText(file.size, i18n.language)}</span>
              </p>
              {/* For the mouse and the finger; with the keyboard it is the input itself. */}
              <label htmlFor={id} aria-hidden="true" className={buttonClass({ variant: 'secondary', size: 'sm', className: cn('min-h-9', disabled ? 'cursor-not-allowed' : 'cursor-pointer') })}>
                {t('lectures.upload.change')}
              </label>
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                onChoose(null);
                input.current?.focus({ preventScroll: true });
              }}
              aria-label={t('lectures.upload.remove')}
              className="-me-1 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container disabled:cursor-not-allowed"
            >
              <Icon name="close" />
            </button>
          </div>
        ) : (
          <label
            htmlFor={id}
            aria-hidden="true"
            className={cn('flex flex-1 flex-col items-center justify-center gap-2 rounded-md p-6 text-center *:pointer-events-none', disabled ? 'cursor-not-allowed' : 'cursor-pointer', !over && 'hover:bg-surface-container')}
          >
            <Icon name="upload" size={30} className={over ? undefined : 'text-primary'} />
            <span className="text-label-lg">{t(over ? 'lectures.upload.dropHere' : 'lectures.upload.drop')}</span>
          </label>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-body-sm text-error">
          {error}
        </p>
      )}
      <p id={`${id}-hint`} className="text-body-sm text-on-surface-variant">
        {hint}
      </p>
    </div>
  );
}
