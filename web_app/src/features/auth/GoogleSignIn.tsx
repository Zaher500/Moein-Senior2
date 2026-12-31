import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { LazyGoogle } from './LazyGoogle';
import type { GoogleLogin } from './useLoginMutation';

interface GoogleSignInProps {
  /** useGoogleLogin(). The page holds it, so its form can wait while Google logs in. */
  login: GoogleLogin;
  /** The page's own form is being sent. */
  blocked: boolean;
  /** Google gave an account: the page clears the errors of its form. */
  onStart: () => void;
}

/** "or" and Google's own button, under the form. Without a client ID there is nothing here. */
export function GoogleSignIn({ login, blocked, onStart }: GoogleSignInProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) return null;
  const start = (credential: string) => {
    onStart();
    return login.mutateAsync(credential);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 text-body-sm text-on-surface-variant">
        <span aria-hidden="true" className="h-px flex-1 bg-outline-variant" />
        {t('auth.google.or')}
        <span aria-hidden="true" className="h-px flex-1 bg-outline-variant" />
      </div>
      <LazyGoogle>
        {({ GoogleButton, GOOGLE_STATUS_TEXT }) => (
          <>
            <GoogleButton pending={login.isPending} pendingText={t('auth.verify.signingIn')} blocked={blocked} onCredential={start} />
            {login.isError && <Banner tone="error">{errorText(describeError(login.error, GOOGLE_STATUS_TEXT))}</Banner>}
          </>
        )}
      </LazyGoogle>
    </div>
  );
}
