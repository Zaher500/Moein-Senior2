import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { useCountdown } from '../../shared/lib/useCountdown';
import { Button } from '../../shared/ui/Button';
import { PasswordField } from '../../shared/ui/PasswordField';
import { useToast } from '../../shared/ui/Toast';
import { focusFirstError, passwordProblems, weakPassword } from './accountRules';
import { forgotPassword, resetPassword } from './api';
import { AuthCard } from './AuthLayout';
import { ErrorFold } from './ErrorFold';
import type { LoginLocationState } from './LoginPage';
import { OTP_LENGTH, OtpInput } from './OtpInput';
import { clearPasswordReset, getPasswordReset, nextCodeAt, noteCodeRequest, RESET_MAX_SENDS, type PasswordReset } from './passwordReset';

const FORM = 'reset';
const CODE = `${FORM}-code`;
const CODE_ERROR = `${CODE}-problem`;
const PASSWORD_MAX = 128;
const emptyDigits = () => Array<string>(OTP_LENGTH).fill('');

type Field = 'code' | 'password' | 'confirm';
type Errors = Partial<Record<Field, string>>;

export function ResetPasswordPage() {
  // Read once: it is cleared after success, and this page must not leave for /forgot-password then.
  const [reset, setReset] = useState(getPasswordReset);
  if (!reset) return <Navigate to="/forgot-password" replace />;
  return <ResetForm reset={reset} onNewCode={setReset} />;
}

function ResetForm({ reset, onNewCode }: { reset: PasswordReset; onNewCode: (reset: PasswordReset) => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const toast = useToast();
  const newCodeToast = useRef(0);

  const [digits, setDigits] = useState(emptyDigits);
  const [values, setValues] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);
  const secondsLeft = useCountdown(nextCodeAt(reset));
  const limited = secondsLeft > 0 && reset.count >= RESET_MAX_SENDS;

  // After the next render: the boxes are empty and can be typed in again.
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest > 0) document.getElementById(`${CODE}-0`)?.focus();
  }, [focusRequest]);
  const emptyCode = () => {
    setDigits(emptyDigits());
    setFocusRequest((n) => n + 1);
  };

  const weak = (problems: ReturnType<typeof passwordProblems>) => problems.map((problem) => t(`passwordReset.weak.${problem}`)).join(' ');

  const checkPasswords = ({ password, confirm }: typeof values): Errors => {
    const found: Errors = {};
    const problems = weakPassword(password);
    if (!password) found.password = t('errors.required');
    else if ([...password].length > PASSWORD_MAX) found.password = t('errors.tooLong', { max: PASSWORD_MAX });
    else if (problems.length) found.password = weak(problems);
    if (!confirm) found.confirm = t('errors.required');
    else if (confirm !== password) found.confirm = t('errors.passwordsDontMatch');
    return found;
  };

  /** What the server said about one of the fields; empty: nothing. */
  const fromServer = (error: unknown): Errors => {
    if (!isApiError(error) || error.status !== 400) return {};
    if (error.formErrors.length) return { password: weak(passwordProblems(error.formErrors)) };
    if (/reset code/i.test(error.message)) return { code: t('passwordReset.choose.codeWrong') };
    return {};
  };

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0, // it holds the password
    mutationFn: resetPassword,
    onSuccess: () => {
      clearPasswordReset();
      toast.dismiss(newCodeToast.current, 'cleared');
      navigate('/login', { replace: true, state: { passwordReset: true } satisfies LoginLocationState });
    },
    onError: (error) => {
      const found = fromServer(error);
      setErrors(found);
      if (found.code) emptyCode();
      else focusFirstError(FORM, found, ['password']);
    },
  });

  const resend = useMutation({
    networkMode: 'always',
    mutationFn: () => forgotPassword({ email: reset.email }),
    onSuccess: () => {
      onNewCode(noteCodeRequest(reset.email));
      setErrors((now) => ({ ...now, code: undefined }));
      save.reset();
      emptyCode();
      newCodeToast.current = toast.show({ message: t('passwordReset.choose.resent') });
    },
  });
  const busy = save.isPending || resend.isPending;

  const update = (field: 'password' | 'confirm', value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    if (submitted) setErrors((now) => ({ code: now.code, ...checkPasswords(next) }));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    save.reset();
    resend.reset();
    setSubmitted(true);
    const otp = digits.join('');
    const found = checkPasswords(values);
    if (otp.length !== OTP_LENGTH) found.code = t('errors.otpRequired');
    setErrors(found);
    if (found.code) return document.getElementById(`${CODE}-${digits.findIndex((digit) => !digit)}`)?.focus();
    if (Object.keys(found).length) return focusFirstError(FORM, found, ['password', 'confirm']);
    save.mutate({ email: reset.email, otp, new_password: values.password, confirm_password: values.confirm });
  };

  const error = save.error ?? resend.error;
  const isAboutField = Object.keys(fromServer(error)).length > 0;
  const failed = !error || isAboutField ? null : isApiError(error) && error.status === 429 ? t('passwordReset.tooMany') : errorText(describeError(error));

  const passwordField = (field: 'password' | 'confirm') => ({
    id: `${FORM}-${field}`,
    label: t(`passwordReset.choose.${field}`),
    autoComplete: 'new-password',
    value: values[field],
    onChange: (event: { target: { value: string } }) => update(field, event.target.value),
    error: errors[field],
    readOnly: save.isPending,
    showLabel: t('ui.showPassword'),
    hideLabel: t('ui.hidePassword'),
  });

  return (
    <AuthCard>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-headline text-headline-lg text-on-surface">{t('passwordReset.choose.title')}</h1>
        <p className="text-body-md text-on-surface-variant">
          {t('passwordReset.choose.text')}{' '}
          <span dir="ltr" className="text-label-lg wrap-anywhere text-on-surface">
            {reset.email}
          </span>
        </p>
      </div>

      <form noValidate onSubmit={onSubmit} className="errors-grow flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          {/* The group of boxes has the same name for screen readers. */}
          <p aria-hidden="true" className="text-label-md text-on-surface">
            {t('passwordReset.choose.code')}
          </p>
          <OtpInput
            id={CODE}
            digits={digits}
            onChange={(next) => {
              setDigits(next);
              setErrors((now) => ({ ...now, code: undefined }));
            }}
            onComplete={() => document.getElementById(`${FORM}-password`)?.focus()}
            groupLabel={t('passwordReset.choose.code')}
            digitLabel={(i) => t('auth.verify.digit', { n: i + 1 })}
            readOnly={busy}
            invalid={!!errors.code}
            describedBy={errors.code ? CODE_ERROR : undefined}
          />
          <ErrorFold id={CODE_ERROR} text={errors.code ?? null} />
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-body-sm text-on-surface-variant">
            <span className="min-w-0 flex-1 basis-48 tabular-nums">
              {limited ? t('passwordReset.choose.wait', { time: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` }) : t('passwordReset.choose.noCode')}
            </span>
            {secondsLeft > 0 && !limited ? (
              <span className="flex min-h-9 items-center tabular-nums">{t('auth.verify.resendIn', { seconds: secondsLeft })}</span>
            ) : (
              // Its text lines up with the edge, also when it is on a line of its own.
              <Button size="sm" variant="ghost" className="-mx-3 min-h-9" loading={resend.isPending} disabled={limited || save.isPending} onClick={() => (save.reset(), resend.mutate())}>
                {t('auth.verify.resend')}
              </Button>
            )}
          </div>
        </div>
        <PasswordField {...passwordField('password')} hint={t('passwordReset.choose.hint')} />
        <PasswordField {...passwordField('confirm')} />
        <ErrorFold banner text={failed} />
        <Button type="submit" fullWidth loading={save.isPending} disabled={resend.isPending} className="mt-2">
          {t('passwordReset.choose.submit')}
        </Button>
      </form>

      <p className="border-t border-outline-variant pt-4 text-center">
        <Link to="/forgot-password" className="text-label-lg text-primary hover:underline">
          {t('auth.verify.changeEmail')}
        </Link>
      </p>
    </AuthCard>
  );
}
