import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PasswordField } from '../../shared/ui/PasswordField';
import { useCurrentUser } from '../auth/guards';
import { AccountSection, AppearanceSection, EditDialog, ForManager, ProfileDialog, type AccountRow } from '../settings/settingsChunk';
import { useAdminPassword } from './useAdminPassword';

/** The rows of Settings, without deleting. The password has a request of its own for admins. */
export function MyAccountPage() {
  const [open, setOpen] = useState<AccountRow>();
  const close = () => setOpen(undefined);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <AccountSection onOpen={setOpen} />
      <AppearanceSection />
      {open === 'password' ? <AdminPasswordDialog onClose={close} /> : open && <ProfileDialog field={open} onClose={close} />}
    </div>
  );
}

function AdminPasswordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  const { field, submit, busy, error, typed } = useAdminPassword('admin-password');
  return (
    <EditDialog title={t('settings.password.save')} save={t('settings.password.save')} changed={typed} busy={busy} error={error} onSubmit={submit} onClose={onClose}>
      <ForManager username={user.username} />
      <PasswordField {...field('current')} label={t('settings.currentPassword')} data-autofocus="" />
      <PasswordField {...field('password')} label={t('settings.password.new')} hint={t('adminPanel.password.hint')} />
      <PasswordField {...field('confirm')} label={t('settings.password.repeat')} />
      <p className="text-body-sm text-on-surface-variant">{t('adminPanel.password.again')}</p>
    </EditDialog>
  );
}
