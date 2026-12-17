import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError, describeFieldMessage } from '../../shared/api/messages';
import { onlyDigits } from '../../shared/lib/digits';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { PasswordField } from '../../shared/ui/PasswordField';
import { TextField } from '../../shared/ui/TextField';
import { signup } from './api';
import { AuthCard } from './AuthLayout';
import { RESEND_COOLDOWN_MS, rememberCredentials, savePendingSignup } from './pendingSignup';

type Field = 'username' | 'email' | 'phone' | 'password' | 'confirm';
type Values = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;

const FIELD_ORDER: Field[] = ['username', 'email', 'phone', 'password', 'confirm'];
// Backend field name → form field.
const SERVER_FIELDS: Record<string, Field> = {
  username: 'username',
  email: 'email',
  phone: 'phone',
  password: 'password',
  password_confirm: 'confirm',
};

// Mirrors the backend rules (Account serializers/models): username ≤ 150, valid email,
// phone ≤ 10 characters, password ≥ 6, passwords match.
const USERNAME_MAX = 150;
const PHONE_MAX = 10;
const PASSWORD_MIN = 6;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SignupPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();

  const [values, setValues] = useState<Values>({ username: '', email: '', phone: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);

  const validate = (v: Values): Errors => {
    const next: Errors = {};
    const username = v.username.trim();
    if (!username) next.username = t('errors.required');
    else if (username.length > USERNAME_MAX) next.username = t('errors.tooLong', { max: USERNAME_MAX });
    if (!v.email.trim()) next.email = t('errors.required');
    else if (!EMAIL_PATTERN.test(v.email.trim())) next.email = t('errors.emailInvalid');
    if (v.phone.length > PHONE_MAX) next.phone = t('errors.phoneDigits');
    if (!v.password) next.password = t('errors.required');
    else if (v.password.length < PASSWORD_MIN) next.password = t('errors.tooShort', { min: PASSWORD_MIN });
    if (!v.confirm) next.confirm = t('errors.required');
    else if (v.confirm !== v.password) next.confirm = t('errors.passwordsDontMatch');
    return next;
  };

  const focusFirst = (errs: Errors) => {
    const first = FIELD_ORDER.find((field) => errs[field]);
    if (first) document.getElementById(`signup-${first}`)?.focus();
  };

  const mutation = useMutation({
    mutationFn: signup,
    onSuccess: (data, body) => {
      // Use the email the server echoes back: verify-otp and resend-otp look it up exactly.
      savePendingSignup({ email: data.email, username: body.username, resendAvailableAt: Date.now() + RESEND_COOLDOWN_MS });
      rememberCredentials(body.username, body.password);
      navigate('/verify-email');
    },
    onError: (error) => {
      if (!isApiError(error)) return;
      const next: Errors = {};
      for (const [serverField, messages] of Object.entries(error.fieldErrors)) {
        const field = SERVER_FIELDS[serverField];
        if (field && messages[0]) next[field] = errorText(describeFieldMessage(messages[0], serverField));
      }
      setErrors(next);
      focusFirst(next);
    },
  });

  const update = (field: Field, raw: string) => {
    const value = field === 'phone' ? onlyDigits(raw) : raw; // ٠١٢ → 012, drops spaces and dashes
    const nextValues = { ...values, [field]: value };
    setValues(nextValues);
    if (submitted) setErrors(validate(nextValues)); // after the first submit, errors update live
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    setSubmitted(true);
    const next = validate(values);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirst(next);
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
        <TextField
          id="signup-username"
          label={t('auth.signup.username')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={values.username}
          onChange={(e) => update('username', e.target.value)}
          error={errors.username}
        />
        <TextField
          id="signup-email"
          label={t('auth.signup.email')}
          type="email"
          inputMode="email"
          dir="ltr"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          value={values.email}
          onChange={(e) => update('email', e.target.value)}
          error={errors.email}
        />
        <TextField
          id="signup-phone"
          label={t('auth.signup.phone')}
          optionalText={t('common.optional')}
          hint={t('auth.signup.phoneHint')}
          type="tel"
          inputMode="numeric"
          dir="ltr"
          autoComplete="tel-national"
          value={values.phone}
          onChange={(e) => update('phone', e.target.value)}
          error={errors.phone}
          className="[&_input]:text-start"
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <PasswordField
            id="signup-password"
            label={t('auth.signup.password')}
            hint={t('auth.signup.passwordHint')}
            autoComplete="new-password"
            value={values.password}
            onChange={(e) => update('password', e.target.value)}
            error={errors.password}
            showLabel={t('ui.showPassword')}
            hideLabel={t('ui.hidePassword')}
          />
          <PasswordField
            id="signup-confirm"
            label={t('auth.signup.confirmPassword')}
            autoComplete="new-password"
            value={values.confirm}
            onChange={(e) => update('confirm', e.target.value)}
            error={errors.confirm}
            showLabel={t('ui.showPassword')}
            hideLabel={t('ui.hidePassword')}
          />
        </div>
        <Button type="submit" fullWidth loading={mutation.isPending} className="mt-2">
          {t('auth.signup.submit')}
        </Button>
      </form>

      <p className="border-t border-outline-variant pt-4 text-center text-body-md text-on-surface-variant">
        {t('auth.signup.haveAccount')}{' '}
        <Link to="/login" className="text-label-lg text-primary hover:underline">
          {t('auth.signup.login')}
        </Link>
      </p>
    </AuthCard>
  );
}
