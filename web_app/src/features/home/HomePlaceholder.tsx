import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { ADMIN_ROLES, useCurrentUser } from '../auth/guards';
import { LogoutButton } from '../auth/LogoutButton';
import { Logo } from '../../shared/ui/Logo';

/** "/": students see the (temporary) home page; admins go to the admin placeholder. */
export function RoleHome() {
  const { user } = useCurrentUser();
  if (ADMIN_ROLES.includes(user.role)) return <Navigate to="/admin" replace />;
  return <HomePlaceholder />;
}

/** Temporary student home until the app shell (checkpoint C). */
export function HomePlaceholder() {
  const { t } = useTranslation();
  const { user } = useCurrentUser();
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 p-8">
      <Logo name={t('app.name')} />
      <h1 className="font-headline text-headline-lg text-on-surface">{t('home.welcome', { username: user.username })}</h1>
      <p className="text-body-lg text-on-surface-variant">{t('home.placeholder')}</p>
      <div className="flex flex-wrap items-center gap-4">
        <LogoutButton />
        {import.meta.env.DEV && (
          <Link to="/dev/styleguide" className="text-label-lg text-primary underline">
            {t('home.styleguideLink')}
          </Link>
        )}
      </div>
    </main>
  );
}
