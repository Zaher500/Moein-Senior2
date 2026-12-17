import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError, type ErrorText } from '../../shared/api/messages';
import { queryKeys } from '../../shared/api/queryClient';
import { useCountdown } from '../../shared/lib/useCountdown';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import { useToast } from '../../shared/ui/Toast';
import { login, resendOtp, verifyOtp } from './api';
import { AuthCard } from './AuthLayout';
import type { LoginLocationState } from './LoginPage';
import { OTP_LENGTH, OtpInput } from './OtpInput';
import {
  RESEND_COOLDOWN_MS,
  clearPendingSignup,
  getPendingSignup,
  savePendingSignup,
  takeCredentials,
  type PendingSignup,
} from './pendingSignup';
import { signIn } from './session';

const OTP_ID = 'otp';
const ERROR_ID = 'otp-error';
const emptyDigits = () => Array<string>(OTP_LENGTH).fill('');

/**
 * What the error means for the form:
 * - retry: wrong code, type again
 * - locked: expired or too many attempts, only a new code helps
 * - restart: the pending sign-up is gone (404) or the username was taken meanwhile
 */
type ErrorKind = 'retry' | 'locked' | 'restart' | 'other';

function classify(error: unknown): { kind: ErrorKind; text: ErrorText } {
  const text = describeError(error);
  if (isApiError(error) && error.fieldErrors.username) {
    return { kind: 'restart', text: { key: 'errors.usernameTaken' } };
  }
  switch (text.key) {
    case 'errors.otpInvalid':
    case 'errors.otpRequired':
      return { kind: 'retry', text };
    case 'errors.otpExpired':
    case 'errors.otpTooManyAttempts':
      return { kind: 'locked', text };
    case 'errors.noPendingRegistration':
      return { kind: 'restart', text };
    default:
      return { kind: 'other', text };
  }
}

export function VerifyEmailPage() {
  // Read once: survives reloads (sessionStorage). Cleared only after success or "use another email".
  const [pending, setPending] = useState<PendingSignup | null>(getPendingSignup);
  if (!pending) return <Navigate to="/signup" replace />;
  return <VerifyForm pending={pending} onPendingChange={setPending} />;
}

function VerifyForm({ pending, onPendingChange }: { pending: PendingSignup; onPendingChange: (p: PendingSignup) => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [digits, setDigits] = useState<string[]>(emptyDigits);
  const [problem, setProblem] = useState<{ kind: ErrorKind; text: ErrorText } | null>(null);
  const [verified, setVerified] = useState(false);
  const secondsLeft = useCountdown(pending.resendAvailableAt);

  // Focus the first box after the next render, when it is enabled again (it may be disabled
  // at the moment the request settles).
  const [focusRequest, setFocusRequest] = useState(0);
  const focusFirstBox = () => setFocusRequest((n) => n + 1);
  useEffect(() => {
    if (focusRequest > 0) document.getElementById(`${OTP_ID}-0`)?.focus();
  }, [focusRequest]);
  const goToLogin = () => {
    const state: LoginLocationState = { username: pending.username, verified: true };
    navigate('/login', { replace: true, state });
  };

  const autoLogin = useMutation({
    mutationFn: async (credentials: { username: string; password: string }) => {
      const data = await login(credentials);
      signIn(data.token);
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.auth.me(data.user.user_id), { user: data.user, student: data.student });
      navigate('/', { replace: true });
    },
    onError: goToLogin, // the account exists; the user can still log in by hand
  });

  const verify = useMutation({
    mutationFn: (code: string) => verifyOtp({ email: pending.email, otp: code }),
    onSuccess: () => {
      setVerified(true);
      // verify-otp returns no token. Log in with the password still in memory, if it is.
      const credentials = takeCredentials();
      clearPendingSignup();
      if (credentials && credentials.username === pending.username) autoLogin.mutate(credentials);
      else goToLogin();
    },
    onError: (error) => {
      const result = classify(error);
      setProblem(result);
      if (result.kind === 'retry') {
        setDigits(emptyDigits());
        focusFirstBox();
      }
    },
  });

  const resend = useMutation({
    mutationFn: () => resendOtp({ email: pending.email }),
    onSuccess: () => {
      const next = { ...pending, resendAvailableAt: Date.now() + RESEND_COOLDOWN_MS };
      savePendingSignup(next);
      onPendingChange(next);
      setProblem(null);
      setDigits(emptyDigits());
      toast.show({ message: t('auth.verify.resent'), tone: 'success' });
      focusFirstBox();
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 429 && error.retryAfterSeconds !== undefined) {
        // Too early: follow the server's own countdown.
        const next = { ...pending, resendAvailableAt: Date.now() + error.retryAfterSeconds * 1000 };
        savePendingSignup(next);
        onPendingChange(next);
      }
      const result = classify(error);
      setProblem(result.kind === 'restart' ? result : { kind: problem?.kind === 'locked' ? 'locked' : 'other', text: result.text });
    },
  });

  const submit = (code: string) => {
    if (verify.isPending || verified) return;
    if (code.length !== OTP_LENGTH) {
      setProblem({ kind: 'retry', text: { key: 'errors.otpRequired' } });
      document.getElementById(`${OTP_ID}-${digits.findIndex((d) => !d)}`)?.focus();
      return;
    }
    setProblem(null);
    verify.mutate(code);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(digits.join(''));
  };

  const restart = () => {
    clearPendingSignup();
    navigate('/signup', { replace: true });
  };

  if (verified) {
    return (
      <AuthCard>
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-success-container text-on-success-container">
            <Icon name="checkCircle" size={24} />
          </span>
          <p role="status" className="font-headline text-title-md text-on-surface">
            {t('auth.verify.success')}
          </p>
          <p className="flex items-center gap-2 text-body-md text-on-surface-variant">
            <Spinner className="text-primary" />
            {t('auth.verify.signingIn')}
          </p>
        </div>
      </AuthCard>
    );
  }

  const locked = problem?.kind === 'locked' || problem?.kind === 'restart';

  return (
    <AuthCard>
      <div className="flex flex-col gap-1.5 text-center">
        <span className="mx-auto mb-1 flex size-12 items-center justify-center rounded-full bg-surface-container text-primary">
          <Icon name="markEmailRead" size={24} />
        </span>
        <h1 className="font-headline text-headline-lg text-on-surface">{t('auth.verify.title')}</h1>
        <p className="text-body-md text-on-surface-variant">
          {t('auth.verify.subtitle')}{' '}
          <span dir="ltr" className="text-label-lg text-on-surface">
            {pending.email}
          </span>
        </p>
      </div>

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        <OtpInput
          id={OTP_ID}
          digits={digits}
          onChange={(next) => {
            setDigits(next);
            if (problem?.kind === 'retry') setProblem(null);
          }}
          onComplete={submit}
          groupLabel={t('auth.verify.codeGroup')}
          digitLabel={(i) => t('auth.verify.digit', { n: i + 1 })}
          disabled={locked}
          readOnly={verify.isPending}
          invalid={problem?.kind === 'retry'}
          describedBy={problem ? ERROR_ID : undefined}
        />

        {problem && (
          <div id={ERROR_ID}>
            <Banner
              tone="error"
              action={
                problem.kind === 'restart' ? (
                  <Button size="sm" variant="secondary" onClick={restart}>
                    {t('auth.verify.backToSignup')}
                  </Button>
                ) : undefined
              }
            >
              {errorText(problem.text)}
            </Banner>
          </div>
        )}

        <Button type="submit" fullWidth loading={verify.isPending} disabled={locked}>
          {t('auth.verify.submit')}
        </Button>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-body-sm text-on-surface-variant">
          <span>{t('auth.verify.noCode')}</span>
          {secondsLeft > 0 ? (
            <span className="tabular-nums">
              {t('auth.verify.resendIn', { seconds: secondsLeft })}
            </span>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              loading={resend.isPending}
              disabled={problem?.kind === 'restart'}
              onClick={() => resend.mutate()}
            >
              {t('auth.verify.resend')}
            </Button>
          )}
        </div>
      </form>

      <button
        type="button"
        onClick={restart}
        className="self-center rounded-sm text-body-sm text-primary hover:underline"
      >
        {t('auth.verify.changeEmail')}
      </button>
    </AuthCard>
  );
}
