import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError, type ErrorText } from '../../shared/api/messages';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/TextField';
import { checkAccount } from './accountRules';
import { forgotPassword } from './api';
import { AuthCard } from './AuthLayout';
import { ErrorFold } from './ErrorFold';
import { noteCodeRequest } from './passwordReset';

/** Asks for the email. The answer is the same whether it has an account or not, so the next page never says which. */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<ErrorText | null>(null);

  const refuse = (found: ErrorText) => {
    setProblem(found);
    document.getElementById('forgot-email')?.focus();
  };

  const send = useMutation({
    networkMode: 'always',
    mutationFn: forgotPassword,
    onSuccess: (_, body) => {
      noteCodeRequest(body.email);
      navigate('/reset-password');
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 400) refuse({ key: 'errors.emailInvalid' });
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (send.isPending) return;
    send.reset();
    const found = checkAccount({ email }).email;
    if (found) return refuse(found);
    setProblem(null);
    send.mutate({ email: email.trim() });
  };

  const { error } = send;
  const failed = !error || (isApiError(error) && error.status === 400) ? null : isApiError(error) && error.status === 429 ? t('passwordReset.tooMany') : errorText(describeError(error));

  return (
    <AuthCard>
      <div className="flex flex-col gap-1.5">
        <h1 className="font-headline text-headline-lg text-on-surface">{t('passwordReset.request.title')}</h1>
        <p className="text-body-md text-on-surface-variant">{t('passwordReset.request.text')}</p>
      </div>

      <form noValidate onSubmit={onSubmit} className="errors-grow flex flex-col gap-4">
        <TextField
          id="forgot-email"
          label={t('auth.signup.email')}
          type="email"
          dir="ltr"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setProblem(null);
          }}
          error={problem ? errorText(problem) : undefined}
          readOnly={send.isPending}
        />
        <ErrorFold banner text={failed} />
        <Button type="submit" fullWidth loading={send.isPending} className="mt-2">
          {t('passwordReset.request.submit')}
        </Button>
      </form>

      <p className="border-t border-outline-variant pt-4 text-center">
        <Link to="/login" className="text-label-lg text-primary hover:underline">
          {t('passwordReset.request.back')}
        </Link>
      </p>
    </AuthCard>
  );
}
