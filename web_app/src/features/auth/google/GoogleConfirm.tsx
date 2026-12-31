import { useMutation } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../../i18n/useErrorText';
import { describeError } from '../../../shared/api/messages';
import { Icon } from '../../../shared/ui/Icon';
import { GoogleButton } from './GoogleButton';
import { confirmWithGoogle, GOOGLE_STATUS_TEXT, OtherGoogleAccount, type GoogleProof } from './googleLogin';

interface GoogleConfirmProps {
  /** The element around this, which can take the focus. */
  id: string;
  proof: GoogleProof | null;
  /** Null: there is none any more. */
  onChange: (proof: GoogleProof | null) => void;
  /** The student went on without a confirmation, or with one that no longer counts. */
  missing: boolean;
  blocked: boolean;
}

/** In place of the current password. It only confirms: the student then presses the button of the dialog. */
export function GoogleConfirm({ id, proof, onChange, missing, blocked }: GoogleConfirmProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [expired, setExpired] = useState(false);
  const confirm = useMutation({ networkMode: 'always', gcTime: 0, mutationFn: confirmWithGoogle, onSuccess: onChange });
  const confirmed = proof !== null && !missing;

  const expire = useEffectEvent(() => {
    setExpired(true);
    onChange(null);
  });
  useEffect(() => {
    if (!proof) return;
    const timer = setTimeout(() => expire(), proof.until - Date.now());
    return () => clearTimeout(timer);
  }, [proof]);

  // Google's button had the focus, and could not keep it while we asked.
  const { isIdle, isPending } = confirm;
  useEffect(() => {
    if (!isIdle && !isPending && document.activeElement === document.body) document.getElementById(id)?.focus();
  }, [isIdle, isPending, confirmed, id]);

  const start = (credential: string) => {
    setExpired(false);
    onChange(null);
    return confirm.mutateAsync(credential);
  };

  if (confirmed) {
    return (
      <p role="status" className="flex min-h-10 items-center gap-2 rounded-md bg-success-container px-3.5 py-2 text-body-md text-on-success-container">
        <Icon name="checkCircle" size={20} />
        {t('auth.google.confirm.done')}
      </p>
    );
  }
  const { error } = confirm;
  const problem = isPending
    ? null
    : expired || (missing && proof)
      ? t('auth.google.confirm.expired')
      : error
        ? error instanceof OtherGoogleAccount
          ? t('auth.google.confirm.other')
          : errorText(describeError(error, GOOGLE_STATUS_TEXT))
        : missing && t('auth.google.confirm.first');
  return (
    <>
      <GoogleButton pending={isPending} pendingText={t('auth.google.confirm.working')} blocked={blocked} onCredential={start} />
      {problem && (
        <p role="alert" className="text-body-sm text-error">
          {problem}
        </p>
      )}
    </>
  );
}
