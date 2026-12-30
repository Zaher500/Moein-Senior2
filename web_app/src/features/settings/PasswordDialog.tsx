import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { PasswordField } from '../../shared/ui/PasswordField';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors } from '../auth/accountRules';
import { useCurrentUser } from '../auth/guards';
import { checkPassword, savePassword, WrongPassword } from './account';
import { CurrentPassword, ForManager, type PasswordProblem } from './CurrentPassword';
import { EditDialog, useSavedToast } from './EditDialog';

const FORM = 'settings-password';
const ORDER = ['current', 'password', 'confirm'];
const EMPTY = { current: '', password: '', confirm: '' };

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const toast = useSavedToast();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async () => {
      await checkPassword(queryClient, values.current);
      await savePassword(queryClient, values.password);
    },
    onSuccess: () => {
      toast.saved(t('settings.password.saved'));
      onClose();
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
    if (field === 'current') setProblem(null);
    else if (submitted) setErrors(checkAccount({ password: next.password, confirm: next.confirm }));
  };

  const onSubmit = () => {
    setSubmitted(true);
    const found = checkAccount({ password: values.password, confirm: values.confirm });
    const missing = values.current ? null : 'required';
    setErrors(found);
    setProblem(missing);
    if (Object.keys(found).length || missing) return focusFirstError(FORM, { ...found, current: missing }, ORDER);
    toast.saving();
    save.mutate();
  };

  const { error, isPending: busy } = save;
  const newField = (field: 'password' | 'confirm') => ({
    id: `${FORM}-${field}`,
    autoComplete: 'new-password',
    value: values[field],
    onChange: (event: { target: { value: string } }) => update(field, event.target.value),
    error: errors[field] && errorText(errors[field]),
    readOnly: busy,
    showLabel: t('ui.showPassword'),
    hideLabel: t('ui.hidePassword'),
  });

  return (
    <EditDialog
      title={t('settings.password.save')}
      save={t('settings.password.save')}
      changed={Object.values(values).some(Boolean)}
      busy={busy}
      error={error instanceof WrongPassword || Object.keys(serverErrors(error)).length ? null : error}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <ForManager username={user.username} />
      <CurrentPassword id={`${FORM}-current`} value={values.current} onChange={(value) => update('current', value)} problem={problem} readOnly={busy} autofocus />
      <PasswordField {...newField('password')} label={t('settings.password.new')} hint={t('auth.signup.passwordHint')} />
      <PasswordField {...newField('confirm')} label={t('settings.password.repeat')} />
      <p className="text-body-sm text-on-surface-variant">{t('settings.password.others')}</p>
    </EditDialog>
  );
}
