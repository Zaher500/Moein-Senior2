import { useTranslation } from 'react-i18next';
import { useUpload, type UploadProgress } from '../../shared/lib/uploadProgress';
import { Icon } from '../../shared/ui/Icon';
import { UploadLine } from '../../shared/ui/UploadStatus';
import { fileProgress } from './create';

/** In the place of the button, as tall as it: how much of the file is sent, that the server is checking it, then a check mark. */
export function SendingFile({ progress }: { progress: UploadProgress }) {
  const { t } = useTranslation();
  const { stage } = useUpload(progress);
  return (
    <div className="flex min-h-12 items-center gap-2">
      <UploadLine progress={progress} label={t('quiz.create.sendingLabel')} texts={{ sending: t('quiz.create.sending'), checking: t('quiz.create.checking'), done: t('quiz.create.started') }} />
      {stage === 'sending' && (
        <button type="button" onClick={fileProgress.cancel} aria-label={t('quiz.create.stopSending')} className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container">
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
