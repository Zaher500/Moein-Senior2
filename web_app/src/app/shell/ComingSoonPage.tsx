import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../../shared/ui/Icon';

/** One placeholder for every section that is not built yet. The page title (h1) is in the header. */
export function ComingSoonPage() {
  const { t } = useTranslation();
  return (
    <section className="mx-auto flex max-w-xl flex-col items-center gap-4 rounded-md border border-outline-variant bg-surface p-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-container text-primary">
        <Icon name="construction" size={24} />
      </span>
      <h2 className="font-headline text-headline-sm text-on-surface">{t('comingSoon.title')}</h2>
      <p className="text-body-md text-on-surface-variant">{t('comingSoon.body')}</p>
      <Link to="/" className="inline-flex items-center gap-2 rounded-md px-4 py-2.5 text-label-lg text-primary hover:bg-surface-container">
        <Icon name="arrowBack" size={18} />
        {t('comingSoon.backHome')}
      </Link>
    </section>
  );
}
