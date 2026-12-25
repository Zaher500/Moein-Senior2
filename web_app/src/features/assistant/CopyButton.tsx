import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { useToast } from '../../shared/ui/Toast';

const COPIED_MS = 2000;

export function CopyButton({ text }: { text: string }) {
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
