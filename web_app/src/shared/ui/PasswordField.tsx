import { useState } from 'react';
import { Icon } from './Icon';
import { TextField, type TextFieldProps } from './TextField';

interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'endSlot'> {
  showLabel: string;
  hideLabel: string;
}

export function PasswordField({ showLabel, hideLabel, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      endSlot={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          className="rounded-sm p-1.5 text-on-surface-variant hover:text-on-surface"
        >
          <Icon name={visible ? 'visibilityOff' : 'visibility'} size={20} />
        </button>
      }
    />
  );
}
