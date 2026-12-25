import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import type { SaveState } from './attemptStore';

// The warning icon keeps the colour of its words: the warning colour is never used on text (contrast.test.ts).
const ICON = { saved: { name: 'check', iconColor: 'text-success' }, waiting: { name: 'warning', iconColor: undefined } } as const;
const TEXT = { saved: 'quiz.save.saved', saving: 'quiz.save.saving', waiting: 'quiz.save.waiting' } as const;

/**
 * Where the answers are. Each change fades in on the same line, which it always fits. Screen readers hear only what
 * matters: that an answer could not be saved, and that it is saved again.
 */
export function SaveStatus({ save, className }: { save: SaveState; className?: string }) {
  const { t } = useTranslation();
  const [heard, setHeard] = useState<'nothing' | 'waiting' | 'again'>('nothing');
  if (save === 'waiting' && heard !== 'waiting') setHeard('waiting');
  if (save === 'saved' && heard === 'waiting') setHeard('again');
  return (
    <>
      <p aria-hidden="true" data-save={save} className={cn('flex min-h-5 items-start gap-1.5 text-body-sm', save === 'waiting' ? 'text-on-surface' : 'text-on-surface-variant', className)}>
        <span key={save} className="content-enter flex items-start gap-1.5">
          <span className="flex h-5 items-center">
            {save === 'saving' ? <Spinner className="size-3.5" /> : <Icon name={ICON[save].name} size={16} className={ICON[save].iconColor} />}
          </span>
          <span>
            {t(TEXT[save])}
            {save === 'waiting' && <span className="max-sm:hidden"> {t('quiz.save.retrying')}</span>}
          </span>
        </span>
      </p>
      <span role="status" className="sr-only">
        {heard === 'waiting' ? `${t('quiz.save.waiting')} ${t('quiz.save.retrying')}` : heard === 'again' ? t('quiz.save.savedAgain') : ''}
      </span>
    </>
  );
}
