import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../shared/ui/Icon';
import { Logo } from '../shared/ui/Logo';

/** Any unknown URL, logged in or not. "/" then routes to login or home as usual. */
export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-6 py-5 md:px-10">
        <Logo name={t('app.name')} />
      </header>
      <main className="flex flex-1 items-start justify-center px-6 py-8 md:items-center">
        <div className="flex w-full max-w-md flex-col items-center gap-5 rounded-md border border-outline-variant bg-surface p-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-surface-container text-primary">
            <Icon name="searchOff" size={24} />
          </span>
          <p className="font-headline text-display-lg text-primary tabular-nums" aria-hidden="true">
            404
          </p>
          <h1 className="font-headline text-headline-md text-on-surface">{t('notFound.title')}</h1>
          <p className="text-body-md text-on-surface-variant">{t('notFound.body')}</p>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-label-lg text-on-primary hover:opacity-95"
          >
            <Icon name="arrowBack" size={18} />
            {t('notFound.backHome')}
          </Link>
        </div>
      </main>
    </div>
  );
}
