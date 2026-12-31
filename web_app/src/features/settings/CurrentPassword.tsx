import { useTranslation } from 'react-i18next';
import { PasswordField } from '../../shared/ui/PasswordField';
import { LazyGoogle } from '../auth/LazyGoogle';
import { useSession } from '../auth/session';
import type { Proof } from './account';

export type PasswordProblem = 'required' | 'wrong';

interface CurrentPasswordProps {
  id: string;
  label?: string;
  value: Proof;
  onChange: (value: Proof) => void;
  problem: PasswordProblem | null;
  disabled?: boolean;
  readOnly?: boolean;
  /** A dialog puts the focus here. */
  autofocus?: boolean;
}

/** Who is there: the current password. In a session that began with Google, Google's button: that student may have none. */
export function CurrentPassword({ id, label, value, onChange, problem, disabled, readOnly, autofocus }: CurrentPasswordProps) {
  const { t } = useTranslation();
  if (useSession()?.googleSub) {
    return (
      // Takes the focus as the field does: the button itself is Google's, and comes later.
      <div id={id} role="group" aria-labelledby={`${id}-label`} tabIndex={-1} className="flex flex-col gap-1.5 rounded-md" {...(autofocus && { 'data-autofocus': '' })}>
        <p id={`${id}-label`} className="text-label-md text-on-surface">
          {t('settings.googleConfirm')}
        </p>
        <LazyGoogle>
          {({ GoogleConfirm }) => <GoogleConfirm id={id} proof={typeof value === 'string' ? null : value} onChange={(proof) => onChange(proof ?? '')} missing={!!problem} blocked={!!(readOnly || disabled)} />}
        </LazyGoogle>
      </div>
    );
  }
  return (
    <PasswordField
      id={id}
      label={label ?? t('settings.currentPassword')}
      autoComplete="current-password"
      value={typeof value === 'string' ? value : ''}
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
