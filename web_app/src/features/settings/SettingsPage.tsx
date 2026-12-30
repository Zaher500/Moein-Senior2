import { useState } from 'react';
import { DeleteSection } from './DeleteSection';
import { PasswordDialog } from './PasswordDialog';
import { ProfileDialog } from './ProfileDialog';
import { AccountSection, AppearanceSection, type AccountRow } from './SettingsRows';

/**
 * Settings: one row for each thing, with how it is now. A button opens a dialog with only that thing. Appearance
 * applies at once and persists through the preferences store (index.html re-applies it before first paint, so a
 * reload does not flash). Logging out is in the menus of the shell.
 */
export function SettingsPage() {
  const [open, setOpen] = useState<AccountRow>();
  const close = () => setOpen(undefined);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <AccountSection onOpen={setOpen} />
      <AppearanceSection />
      <DeleteSection />
      {open === 'password' ? <PasswordDialog onClose={close} /> : open && <ProfileDialog field={open} onClose={close} />}
    </div>
  );
}
