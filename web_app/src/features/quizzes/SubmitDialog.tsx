import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import type { SubmitStep } from './useSubmitQuiz';

interface SubmitDialogProps {
  step: SubmitStep;
  onAsk: () => void;
  onSubmit: () => void;
  onClose: () => void;
}

/** The last question before submitting, and what to do when it did not work. */
export function SubmitDialog({ step, onAsk, onSubmit, onClose }: SubmitDialogProps) {
  const { t } = useTranslation();
  if (step === null || step === 'saving') return null;
  if (step === 'unsaved') {
    return (
      <ConfirmDialog key="unsaved" tone="primary" title={t('quiz.submit.unsavedTitle')} confirmLabel={t('common.retry')} onConfirm={onAsk} onClose={onClose}>
        {t('quiz.submit.unsavedBody')}
      </ConfirmDialog>
    );
  }
  const error = step === 'notReceived' ? t('quiz.submit.notReceived') : step === 'unknown' ? t('quiz.submit.unknown') : null;
  return (
    <ConfirmDialog key="confirm" tone="primary" title={t('quiz.submit.title')} confirmLabel={t('quiz.submit.confirm')} busy={step === 'submitting'} error={error} onConfirm={onSubmit} onClose={onClose}>
      {t('quiz.submit.body')}
    </ConfirmDialog>
  );
}
