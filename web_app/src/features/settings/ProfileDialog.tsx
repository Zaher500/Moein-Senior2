import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { describeError, type ErrorText } from '../../shared/api/messages';
import { checkAccount, focusFirstError, serverErrors } from '../auth/accountRules';
import { useCurrentUser } from '../auth/guards';
import { ProfileInput, type ProfileField } from '../auth/ProfileFields';
import { checkPassword, saveProfile, WrongPassword } from './account';
import { CurrentPassword, ForManager, type PasswordProblem } from './CurrentPassword';
import { EditDialog, useSavedToast } from './EditDialog';

const FORM = 'settings';
const TAKEN = { username: 'errors.usernameTaken', email: 'errors.emailTaken', phone: '' } as const;

/** Username, email or phone: one of them. A new email also asks for the password. */
export function ProfileDialog({ field, onClose }: { field: ProfileField; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useSavedToast();
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const saved = user[field] ?? '';
  const isEmail = field === 'email';

  const [typed, setTyped] = useState(saved);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ErrorText>();
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const value = typed.trim();

  /** The backend says some of these about the whole form, others about the field. */
  const fieldError = (failure: unknown) => {
    const text = describeError(failure);
    return serverErrors(failure)[field] ?? (text.key === TAKEN[field] ? text : undefined);
  };
  const focusError = (onField: unknown, onPassword?: unknown) => focusFirstError(FORM, { [field]: onField, current: onPassword }, [field, 'current']);

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async () => {
      if (isEmail) await checkPassword(queryClient, password);
      await saveProfile(queryClient, { [field]: value });
    },
    onSuccess: () => {
      toast.saved(t('settings.saved'));
      onClose();
    },
    onError: (failure) => {
      if (failure instanceof WrongPassword) {
        setProblem('wrong');
        return focusError(false, true);
      }
      const found = fieldError(failure);
      setError(found);
      focusError(found);
    },
  });

  const onSubmit = () => {
    setSubmitted(true);
    const found = checkAccount({ [field]: value })[field];
    const missing = isEmail && !password ? 'required' : null;
    setError(found);
    setProblem(missing);
    if (found || missing) return focusError(found, missing);
    toast.saving();
    save.mutate();
  };

  return (
    <EditDialog
      title={t(field === 'phone' && !saved ? 'settings.title.addPhone' : `settings.title.${field}`)}
      save={t('settings.save')}
      changed={value !== saved}
      busy={save.isPending}
      error={save.error instanceof WrongPassword || fieldError(save.error) ? null : save.error}
      onSubmit={onSubmit}
      onClose={onClose}
    >
      <ProfileInput
        field={field}
        form={FORM}
        value={typed}
        error={error}
        hint={isEmail ? t('settings.emailHint') : undefined}
        readOnly={save.isPending}
        autofocus
        onChange={(next) => {
          setTyped(next);
          setError(submitted ? checkAccount({ [field]: next.trim() })[field] : undefined);
        }}
      />
      {isEmail && (
        <>
          <ForManager username={user.username} />
          <CurrentPassword
            id={`${FORM}-current`}
            value={password}
            onChange={(next) => {
              setPassword(next);
              setProblem(null);
            }}
            problem={problem}
            readOnly={save.isPending}
          />
        </>
      )}
    </EditDialog>
  );
}
