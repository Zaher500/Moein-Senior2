import { useTranslation } from 'react-i18next';
import { useCurrentUser } from '../auth/guards';

/** Temporary student home inside the shell; the dashboard comes in a later card. */
export function HomePage() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-2 rounded-md border border-outline-variant bg-surface p-6">
      <h2 className="font-headline text-headline-sm text-on-surface">{t('home.welcome', { username: user.username })}</h2>
      <p className="text-body-lg text-on-surface-variant">{t('home.placeholder')}</p>
    </section>
  );
}
