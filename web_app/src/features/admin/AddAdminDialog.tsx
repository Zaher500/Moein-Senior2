import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../shared/api/errors';
import { mapBackendMessage } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { checkAccount, focusFirstError, serverErrors, type AccountErrors } from '../auth/accountRules';
import { ProfileInput } from '../auth/ProfileFields';
import { EditDialog, useSavedToast } from '../settings/settingsChunk';
import { createAdmin } from './api';
import { isRefused, useProblemText } from './parts';
import { PermissionFields } from './PermissionFields';

const FORM = 'new-admin';

/** No answer: the admin may have been added, and nobody has seen the temporary password. */
const isLost = (error: unknown) => isApiError(error) && (error.status === 0 || (error.status >= 500 && mapBackendMessage(error.message)?.key !== 'errors.serviceUnavailable'));

export interface NewAdmin {
  username: string;
  password: string;
}

export function AddAdminDialog({ onAdded, onLost, onClose }: { onAdded: (admin: NewAdmin) => void; onLost: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const problem = useProblemText();
  const toast = useSavedToast();
  const [values, setValues] = useState({ username: '', email: '' });
  const [permissions, setPermissions] = useState<string[]>([]);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [submitted, setSubmitted] = useState(false);

  // gcTime 0: the answer has the temporary password, and must not stay in memory after this window.
  const add = useMutation({
    networkMode: 'always',
    gcTime: 0,
    mutationFn: createAdmin,
    onSuccess: (admin) => onAdded({ username: admin.username, password: admin.temporary_password }),
    onError: (error) => {
      const found = serverErrors(error);
      setErrors(found);
      focusFirstError(FORM, found);
      if (isLost(error)) onLost();
    },
  });
  const failed = add.error && !add.isPending && !Object.keys(serverErrors(add.error)).length;

  return (
    <EditDialog
      title={t('adminPanel.admins.add')}
      save={t('adminPanel.admins.add')}
      changed={!isRefused(add.error)}
      busy={add.isPending}
      error={null}
      onSubmit={() => {
        setSubmitted(true);
        const trimmed = { username: values.username.trim(), email: values.email.trim() };
        const found = checkAccount(trimmed);
        setErrors(found);
        if (Object.keys(found).length) return focusFirstError(FORM, found);
        toast.saving();
        add.mutate({ ...trimmed, permissions });
      }}
      onClose={onClose}
    >
      {(['username', 'email'] as const).map((field) => (
        <ProfileInput
          key={field}
          field={field}
          form={FORM}
          value={values[field]}
          error={errors[field]}
          autoComplete="off"
          readOnly={add.isPending}
          autofocus={field === 'username'}
          onChange={(value) => {
            setValues({ ...values, [field]: value });
            setErrors({ ...errors, [field]: submitted ? checkAccount({ [field]: value })[field] : undefined });
          }}
        />
      ))}
      <PermissionFields value={permissions} onChange={setPermissions} disabled={add.isPending} />
      {failed && <Banner tone="error">{isLost(add.error) ? t('adminPanel.admins.lost') : problem(add.error)}</Banner>}
    </EditDialog>
  );
}
