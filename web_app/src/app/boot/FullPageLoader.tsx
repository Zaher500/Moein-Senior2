import { useTranslation } from 'react-i18next';
import { Logo } from '../../shared/ui/Logo';
import { Spinner } from '../../shared/ui/Spinner';

/** Shown while GET /api/me/ confirms a stored session, so the login page never flashes. */
export function FullPageLoader() {
  const { t } = useTranslation();
  return (
    <main aria-busy="true" className="flex min-h-dvh flex-col items-center justify-center gap-5 p-6">
      <Logo name={t('app.name')} />
      <div className="flex items-center gap-2.5 text-primary">
        <Spinner />
        <p role="status" className="text-body-md text-on-surface-variant">
          {t('boot.loading')}
        </p>
      </div>
    </main>
  );
}
