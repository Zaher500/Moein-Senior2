import type { InputHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import type { ErrorText } from '../../shared/api/messages';
import { useErrorText } from '../../i18n/useErrorText';
import { TextField } from '../../shared/ui/TextField';
import { asTyped } from './accountRules';

export type ProfileField = 'username' | 'email' | 'phone';

const INPUT: Record<ProfileField, InputHTMLAttributes<HTMLInputElement>> = {
  username: { autoComplete: 'username', autoCapitalize: 'none', spellCheck: false },
  email: { type: 'email', inputMode: 'email', dir: 'ltr', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false },
  phone: { type: 'tel', inputMode: 'numeric', dir: 'ltr', autoComplete: 'tel-national', className: '[&_input]:text-start' },
};

interface ProfileInputProps {
  field: ProfileField;
  /** The start of the id: `${form}-${field}`. */
  form: string;
  value: string;
  error?: ErrorText;
  onChange: (value: string) => void;
  hint?: string;
  /** "off" for someone else's data: the browser would offer one's own. */
  autoComplete?: string;
  readOnly?: boolean;
  /** A dialog puts the focus here. */
  autofocus?: boolean;
}

/** Username, email or phone, for sign-up and Settings. */
export function ProfileInput({ field, form, value, error, onChange, hint, autofocus, ...rest }: ProfileInputProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return (
    <TextField
      {...INPUT[field]}
      {...rest}
      id={`${form}-${field}`}
      label={t(`auth.signup.${field}`)}
      value={value}
      onChange={(event) => onChange(asTyped(field, event.target.value))}
      error={error && errorText(error)}
      optionalText={field === 'phone' ? t('common.optional') : undefined}
      hint={field === 'phone' ? t('auth.signup.phoneHint') : hint}
      {...(autofocus && { 'data-autofocus': '' })}
    />
  );
}
