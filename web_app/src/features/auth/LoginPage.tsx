import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError, describeFieldMessage } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { PasswordField } from '../../shared/ui/PasswordField';
import { TextField } from '../../shared/ui/TextField';
import { login } from './api';
import { AuthCard } from './AuthLayout';
import { GoogleSignIn } from './GoogleSignIn';
import { getLastEndReason } from './session';
import { useGoogleLogin, useLoginMutation } from './useLoginMutation';

/** Set by the verify page when the user must log in by hand after confirming the email. */
export interface LoginLocationState {
  username?: string;
  verified?: boolean;
  /** A new password was set (/reset-password). */
  passwordReset?: boolean;
}

type Field = 'username' | 'password';

export function LoginPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const state = (useLocation().state ?? null) as LoginLocationState | null;

  const [username, setUsername] = useState(state?.username ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});

  const mutation = useLoginMutation(login, (error) => {
    // A 401 with blank fields comes back as DRF field errors.
    if (isApiError(error)) {
      const next: Partial<Record<Field, string>> = {};
      for (const field of ['username', 'password'] as const) {
        const message = error.fieldErrors[field]?.[0];
        if (message) next[field] = errorText(describeFieldMessage(message, field));
      }
      setErrors(next);
    }
  });
  const google = useGoogleLogin();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || google.isPending) return;
    google.reset();
    const next: Partial<Record<Field, string>> = {};
    if (!username.trim()) next.username = t('errors.required');
    if (!password) next.password = t('errors.required');
    setErrors(next);
    const firstInvalid = (['username', 'password'] as const).find((f) => next[f]);
    if (firstInvalid) {
      document.getElementById(`login-${firstInvalid}`)?.focus();
      return;
    }
    mutation.mutate({ username: username.trim(), password });
  };

  const ended = getLastEndReason();
  const deleted = ended === 'deleted';
  const showFormError = mutation.isError && Object.keys(errors).length === 0;

  return (
    <AuthCard>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-headline text-headline-lg text-on-surface">{t('auth.login.title')}</h1>
        {/* "Welcome back" is no word for someone who has just deleted the account. */}
        {!deleted && <p className="text-body-md text-on-surface-variant">{t('auth.login.subtitle')}</p>}
      </div>

      {state?.verified && !mutation.isError && <Banner tone="success">{t('auth.login.verified')}</Banner>}
      {deleted && !mutation.isError && <Banner tone="success">{t('auth.login.deleted')}</Banner>}
      {state?.passwordReset && !mutation.isError && <Banner tone="success">{t('passwordReset.done')}</Banner>}
      {ended === 'passwordChanged' && !state?.passwordReset && !mutation.isError && <Banner tone="success">{t('auth.login.passwordChanged')}</Banner>}
      {showFormError && (
        <Banner tone="error">{errorText(describeError(mutation.error, { 401: 'errors.invalidCredentials' }))}</Banner>
      )}

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          id="login-username"
          label={t('auth.login.username')}
          placeholder={t('auth.login.usernamePlaceholder')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={errors.username}
        />
        <PasswordField
          id="login-password"
          label={t('auth.login.password')}
          placeholder={t('auth.login.passwordPlaceholder')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          showLabel={t('ui.showPassword')}
          hideLabel={t('ui.hidePassword')}
        />
        <Link to="/forgot-password" className="-mt-1 self-end text-label-md text-primary hover:underline">
          {t('passwordReset.link')}
        </Link>
        <Button type="submit" fullWidth loading={mutation.isPending} disabled={google.isPending} className="mt-2">
          {t('auth.login.submit')}
        </Button>
      </form>

      <GoogleSignIn
        login={google}
        blocked={mutation.isPending}
        onStart={() => {
          mutation.reset();
          setErrors({});
        }}
      />

      <p className="border-t border-outline-variant pt-4 text-center text-body-md text-on-surface-variant">
        {t('auth.login.noAccount')}{' '}
        <Link to="/signup" className="text-label-lg text-primary hover:underline">
          {t('auth.login.createAccount')}
        </Link>
      </p>
    </AuthCard>
  );
}
