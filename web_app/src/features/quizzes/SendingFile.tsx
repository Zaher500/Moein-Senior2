import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { fileProgress, type FileProgress } from './create';

/** In the place of the button, as tall as it: how much of the file is sent, then that the server is checking it. */
export function SendingFile({ progress: { sent, percent } }: { progress: FileProgress }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-12 items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {/* Only the step is read out; the number is on the bar. */}
        <p className="flex justify-between gap-3 text-label-lg text-on-surface">
          <span aria-live="polite">{t(sent ? 'quiz.create.checking' : 'quiz.create.sending')}</span>
          {!sent && (
            <span aria-hidden="true" className="tabular-nums">
              {Math.round(percent)}%
            </span>
          )}
        </p>
        <ProgressBar label={t('quiz.create.sendingLabel')} value={sent ? undefined : percent} />
      </div>
      {!sent && (
        <button type="button" onClick={fileProgress.cancel} aria-label={t('quiz.create.stopSending')} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container">
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
