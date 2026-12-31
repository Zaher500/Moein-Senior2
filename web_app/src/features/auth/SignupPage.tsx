import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { PasswordField } from '../../shared/ui/PasswordField';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors, type AccountField, type AccountValues } from './accountRules';
import { googleLogin, signup } from './api';
import { AuthCard } from './AuthLayout';
import { GoogleSignIn } from './GoogleSignIn';
import { ProfileInput } from './ProfileFields';
import { RESEND_COOLDOWN_MS, rememberCredentials, savePendingSignup } from './pendingSignup';
import { useLoginMutation } from './useLoginMutation';

export function SignupPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();

  const [values, setValues] = useState<AccountValues>({ username: '', email: '', phone: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<AccountErrors>({});
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: signup,
    onSuccess: (data, body) => {
      // Use the email the server echoes back: verify-otp and resend-otp look it up exactly.
      savePendingSignup({ email: data.email, username: body.username, resendAvailableAt: Date.now() + RESEND_COOLDOWN_MS });
      rememberCredentials(body.username, body.password);
      navigate('/verify-email');
    },
    onError: (error) => {
      const next = serverErrors(error);
      setErrors(next);
      focusFirstError('signup', next);
    },
  });

  const google = useLoginMutation(googleLogin);

  const update = (field: AccountField, value: string) => {
    const nextValues = { ...values, [field]: value };
    setValues(nextValues);
    if (submitted) setErrors(checkAccount(nextValues)); // after the first submit, errors update live
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || google.isPending) return;
    google.reset();
    setSubmitted(true);
    const next = checkAccount(values);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirstError('signup', next);
      return;
    }
    mutation.mutate({
      username: values.username.trim(),
      email: values.email.trim(),
      phone: values.phone, // always sent; "" when empty (a missing key is a backend 500)
      password: values.password,
      password_confirm: values.confirm,
    });
  };

  // Field errors show on their fields; the banner is for non_field_errors and failures with no fields.
  const error = mutation.error;
  const showBanner =
    error !== null &&
    (!isApiError(error) || error.formErrors.length > 0 || Object.keys(error.fieldErrors).length === 0);
  const formError = showBanner ? errorText(describeError(error)) : null;

  return (
    <AuthCard wide>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-headline text-headline-lg text-on-surface">{t('auth.signup.title')}</h1>
        <p className="text-body-md text-on-surface-variant">{t('auth.signup.subtitle')}</p>
      </div>

      {formError && <Banner tone="error">{formError}</Banner>}

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {(['username', 'email', 'phone'] as const).map((field) => (
          <ProfileInput key={field} field={field} form="signup" value={values[field]} error={errors[field]} onChange={(value) => update(field, value)} />
        ))}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <PasswordField
            id="signup-password"
            label={t('auth.signup.password')}
            hint={t('auth.signup.passwordHint')}
            autoComplete="new-password"
            value={values.password}
            onChange={(e) => update('password', e.target.value)}
            error={errors.password && errorText(errors.password)}
            showLabel={t('ui.showPassword')}
            hideLabel={t('ui.hidePassword')}
          />
          <PasswordField
            id="signup-confirm"
            label={t('auth.signup.confirmPassword')}
            autoComplete="new-password"
            value={values.confirm}
            onChange={(e) => update('confirm', e.target.value)}
            error={errors.confirm && errorText(errors.confirm)}
            showLabel={t('ui.showPassword')}
            hideLabel={t('ui.hidePassword')}
          />
        </div>
        <Button type="submit" fullWidth loading={mutation.isPending} disabled={google.isPending} className="mt-2">
          {t('auth.signup.submit')}
        </Button>
      </form>

      <GoogleSignIn
        login={google}
        blocked={mutation.isPending}
        onStart={() => {
          mutation.reset();
          setErrors({});
          setSubmitted(false);
        }}
      />

      <p className="border-t border-outline-variant pt-4 text-center text-body-md text-on-surface-variant">
        {t('auth.signup.haveAccount')}{' '}
        <Link to="/login" className="text-label-lg text-primary hover:underline">
          {t('auth.signup.login')}
        </Link>
      </p>
    </AuthCard>
  );
}
