import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Fold } from '../../shared/ui/Fold';
import { PasswordField } from '../../shared/ui/PasswordField';
import { useToast } from '../../shared/ui/Toast';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors } from '../auth/accountRules';
import { useCurrentUser } from '../auth/guards';
import { checkPassword, savePassword, WrongPassword } from './account';
import { CurrentPassword, ForManager, type PasswordProblem } from './CurrentPassword';
import { Section } from './Section';

const FORM = 'settings-password';
const ORDER = ['current', 'password', 'confirm'];
const EMPTY = { current: '', password: '', confirm: '' };

export function PasswordSection() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState(false);

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async () => {
      await checkPassword(queryClient, values.current);
      await savePassword(queryClient, values.password);
    },
    onSuccess: () => {
      setValues(EMPTY);
      setSubmitted(false);
      setDone(true);
      toast.show({ message: t('settings.password.saved'), tone: 'success' });
    },
    onError: (error) => {
      if (error instanceof WrongPassword) {
        setProblem('wrong');
        return focusFirstError(FORM, { current: true }, ORDER);
      }
      const found = serverErrors(error);
      setErrors(found);
      focusFirstError(FORM, found, ORDER);
    },
  });

  const update = (field: keyof typeof EMPTY, value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    setDone(false);
    if (field === 'current') setProblem(null);
    else if (submitted) setErrors(checkAccount({ password: next.password, confirm: next.confirm }));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setSubmitted(true);
    const found = checkAccount({ password: values.password, confirm: values.confirm });
    const missing = values.current ? null : 'required';
    setErrors(found);
    setProblem(missing);
    if (Object.keys(found).length || missing) return focusFirstError(FORM, { ...found, current: missing }, ORDER);
    save.mutate();
  };

  const { error } = save;
  const onForm = error && !(error instanceof WrongPassword) && !Object.keys(serverErrors(error)).length;
  const newField = (field: 'password' | 'confirm') => ({
    id: `${FORM}-${field}`,
    autoComplete: 'new-password',
    value: values[field],
    onChange: (event: { target: { value: string } }) => update(field, event.target.value),
    error: errors[field] && errorText(errors[field]),
    showLabel: t('ui.showPassword'),
    hideLabel: t('ui.hidePassword'),
  });

  return (
    <Section id={FORM} title={t('auth.signup.password')}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <ForManager username={user.username} />
        <CurrentPassword id={`${FORM}-current`} value={values.current} onChange={(value) => update('current', value)} problem={problem} />
        <PasswordField {...newField('password')} label={t('settings.password.new')} hint={t('auth.signup.passwordHint')} />
        <PasswordField {...newField('confirm')} label={t('settings.password.repeat')} />
        {onForm && <Banner tone="error">{errorText(describeError(error))}</Banner>}
        <div>
          <Button type="submit" loading={save.isPending}>
            {t('settings.password.save')}
          </Button>
          <Fold open={done}>
            <p className="pt-3 text-body-sm text-on-surface-variant">{t('settings.password.others')}</p>
          </Fold>
        </div>
      </form>
    </Section>
  );
}
