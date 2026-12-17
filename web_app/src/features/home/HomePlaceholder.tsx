import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Logo } from '../../shared/ui/Logo';

/** Temporary page until the app shell (checkpoint C). */
export function HomePlaceholder() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-8">
      <Logo name={t('app.name')} />
      <p className="text-body-lg text-on-surface-variant">{t('home.placeholder')}</p>
      {import.meta.env.DEV && (
        <Link to="/dev/styleguide" className="text-label-lg text-primary underline">
          {t('home.styleguideLink')}
        </Link>
      )}
    </main>
  );
}
