import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../shared/api/errors';
import { focusFirstError } from '../auth/accountRules';
import { signOut } from '../auth/session';
import { changePassword } from './api';

const ORDER = ['current', 'password', 'confirm'] as const;
type Field = (typeof ORDER)[number];
type Problem = 'required' | 'wrong' | 'mismatch' | 'same' | 'short' | 'common' | 'numeric' | 'likeName' | 'likeEmail' | 'other';
type Problems = Partial<Record<Field, Problem[]>>;

const MIN = 8;

/** Django's rules (AUTH_PASSWORD_VALIDATORS in the Account settings) say what is wrong in English sentences. */
const RULES: Array<[RegExp, Problem]> = [
  [/too short/i, 'short'],
  [/too common/i, 'common'],
  [/entirely numeric/i, 'numeric'],
  [/too similar to the email/i, 'likeEmail'],
  [/too similar/i, 'likeName'],
];

function check({ current, password, confirm }: Record<Field, string>): Problems {
  const weak: Problem[] = [];
  if (!password) weak.push('required');
  else if (password === current) weak.push('same');
  else {
    if ([...password].length < MIN) weak.push('short');
    if (/^\d+$/.test(password)) weak.push('numeric');
  }
  return {
    ...(!current && { current: ['required'] }),
    ...(weak.length && { password: weak }),
    ...(!confirm ? { confirm: ['required'] } : confirm !== password && { confirm: ['mismatch'] }),
  };
}

/** Null: it says nothing about one of the fields. */
function fromServer(error: unknown): Problems | null {
  if (!isApiError(error) || error.status !== 400) return null;
  if (error.formErrors.length) return { password: [...new Set(error.formErrors.map((text) => RULES.find(([rule]) => rule.test(text))?.[1] ?? 'other'))] };
  if (/incorrect current/i.test(error.message)) return { current: ['wrong'] };
  if (/must be different/i.test(error.message)) return { password: ['same'] };
  if (/do not match/i.test(error.message)) return { confirm: ['mismatch'] };
  return null;
}

/**
 * An admin's password, for the first login and for My account. The server ends every session of the admin when it is
 * changed, this one too, so afterwards the login page opens and says so. `temporary`: how the current one is called.
 */
export function useAdminPassword(form: string, temporary = false) {
  const { t } = useTranslation();
  const [values, setValues] = useState({ current: '', password: '', confirm: '' });
  const [problems, setProblems] = useState<Problems>({});
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: () => changePassword({ current_password: values.current, new_password: values.password, confirm_password: values.confirm }),
    onSuccess: () => signOut('passwordChanged'),
    onError: (error) => {
      const found = fromServer(error) ?? {};
      setProblems(found);
      focusFirstError(form, found, ORDER);
    },
  });

  const text = (field: Field) =>
    problems[field]?.map((problem) => (problem === 'required' ? t('errors.required') : problem === 'mismatch' ? t('errors.passwordsDontMatch') : problem === 'wrong' ? t(temporary ? 'adminPanel.password.wrongTemporary' : 'settings.wrongPassword') : t(`adminPanel.password.${problem}`))).join(' ');

  return {
    busy: save.isPending,
    /** What went wrong and belongs to no field. */
    error: fromServer(save.error) ? null : save.error,
    typed: Object.values(values).some(Boolean),
    submit: () => {
      if (save.isPending) return;
      setSubmitted(true);
      const found = check(values);
      setProblems(found);
      if (Object.keys(found).length) return focusFirstError(form, found, ORDER);
      save.mutate();
    },
    field: (field: Field) => ({
      id: `${form}-${field}`,
      autoComplete: field === 'current' ? 'current-password' : 'new-password',
      value: values[field],
      onChange: ({ target }: { target: { value: string } }) => {
        const next = { ...values, [field]: target.value };
        setValues(next);
        // What the server said about the others stays until they are changed.
        if (submitted) setProblems((now) => ({ ...now, [field]: check(next)[field], ...(field === 'password' && next.confirm && { confirm: check(next).confirm }) }));
      },
      error: text(field),
      readOnly: save.isPending,
      showLabel: t('ui.showPassword'),
      hideLabel: t('ui.hidePassword'),
    }),
  };
}
