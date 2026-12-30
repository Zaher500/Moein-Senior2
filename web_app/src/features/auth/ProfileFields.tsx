import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { TextField } from '../../shared/ui/TextField';
import { asTyped, type AccountErrors } from './accountRules';

export type ProfileField = 'username' | 'email' | 'phone';

interface ProfileFieldsProps {
  /** The start of the ids: `${form}-username` and so on. */
  form: string;
  values: Record<ProfileField, string>;
  errors: AccountErrors;
  onChange: (field: ProfileField, value: string) => void;
  /** Right under the email. */
  underEmail?: ReactNode;
}

/** Username, email and phone, for sign-up and Settings. */
export function ProfileFields({ form, values, errors, onChange, underEmail }: ProfileFieldsProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const common = (field: ProfileField) => ({
    id: `${form}-${field}`,
    label: t(`auth.signup.${field}`),
    value: values[field],
    onChange: (event: { target: { value: string } }) => onChange(field, asTyped(field, event.target.value)),
    error: errors[field] && errorText(errors[field]),
  });
  return (
    <>
      <TextField {...common('username')} autoComplete="username" autoCapitalize="none" spellCheck={false} />
      <TextField {...common('email')} type="email" inputMode="email" dir="ltr" autoComplete="email" autoCapitalize="none" spellCheck={false} />
      {underEmail}
      <TextField
        {...common('phone')}
        optionalText={t('common.optional')}
        hint={t('auth.signup.phoneHint')}
        type="tel"
        inputMode="numeric"
        dir="ltr"
        autoComplete="tel-national"
        className="[&_input]:text-start"
      />
    </>
  );
}
