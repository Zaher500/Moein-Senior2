import { useTranslation } from 'react-i18next';
import { useCurrentUser } from '../auth/guards';
import { LogoutButton } from '../auth/LogoutButton';
import { Banner } from '../../shared/ui/Banner';
import { Logo } from '../../shared/ui/Logo';

/** ADMIN / MAIN_ADMIN land here. The admin console (incl. forced password change) is a later card. */
export function AdminPlaceholder() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 p-8">
      <Logo name={t('app.name')} />
      <h1 className="font-headline text-headline-lg text-on-surface">{t('admin.title')}</h1>
      <Banner tone="info">{t('admin.placeholder')}</Banner>
      <p className="text-body-md text-on-surface-variant">{t('admin.signedInAs', { username: user.username })}</p>
      <div>
        <LogoutButton />
      </div>
    </main>
  );
}
