import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Logo } from '../../shared/ui/Logo';
import { PasswordField } from '../../shared/ui/PasswordField';
import { useCurrentUser } from '../auth/guards';
import { LogoutButton } from '../auth/LogoutButton';
import { ForManager } from '../settings/settingsChunk';
import { AppearanceButtons } from './AppearanceButtons';
import { useAdminPassword } from './useAdminPassword';

/** The only page of an admin who still has the temporary password. */
export function FirstPasswordPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { user } = useCurrentUser();
  const { field, submit, busy, error } = useAdminPassword('first-password', true);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-end gap-2 px-6 py-5 md:px-10">
        <AppearanceButtons />
        <LogoutButton />
      </header>
      <main className="flex flex-1 flex-col items-center gap-6 px-6 pb-8 md:justify-center">
        <Logo name={t('app.name')} />
        <div className="flex w-full max-w-md flex-col gap-6 rounded-md border border-outline-variant bg-surface p-6 sm:p-8">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-headline text-headline-lg text-on-surface">{t('admin.password')}</h1>
            <p className="text-body-md text-on-surface-variant">{t('adminPanel.password.first')}</p>
          </div>
          {!!error && !busy && <Banner tone="error">{errorText(describeError(error))}</Banner>}
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            className="flex flex-col gap-4"
          >
            <ForManager username={user.username} />
            <PasswordField {...field('current')} label={t('adminPanel.password.temporary')} />
            <PasswordField {...field('password')} label={t('settings.password.new')} hint={t('adminPanel.password.hint')} />
            <PasswordField {...field('confirm')} label={t('settings.password.repeat')} />
            <Button type="submit" fullWidth loading={busy}>
              {t('settings.password.save')}
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
