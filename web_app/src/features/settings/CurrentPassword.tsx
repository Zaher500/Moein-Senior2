import { useTranslation } from 'react-i18next';
import { PasswordField } from '../../shared/ui/PasswordField';

export type PasswordProblem = 'required' | 'wrong';

interface CurrentPasswordProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  problem: PasswordProblem | null;
  disabled?: boolean;
  readOnly?: boolean;
  /** A dialog puts the focus here. */
  autofocus?: boolean;
}

export function CurrentPassword({ id, label, value, onChange, problem, disabled, readOnly, autofocus }: CurrentPasswordProps) {
  const { t } = useTranslation();
  return (
    <PasswordField
      id={id}
      label={label ?? t('settings.currentPassword')}
      autoComplete="current-password"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      error={problem ? t(problem === 'wrong' ? 'settings.wrongPassword' : 'errors.required') : undefined}
      disabled={disabled}
      readOnly={readOnly}
      showLabel={t('ui.showPassword')}
      hideLabel={t('ui.hidePassword')}
      {...(autofocus && { 'data-autofocus': '' })}
    />
  );
}

/** Tells a password manager whose password this is. */
export const ForManager = ({ username }: { username: string }) => <input type="text" autoComplete="username" value={username} readOnly hidden />;
