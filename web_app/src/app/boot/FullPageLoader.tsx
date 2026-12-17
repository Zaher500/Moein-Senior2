import { useTranslation } from 'react-i18next';
import { Logo } from '../../shared/ui/Logo';
import { Spinner } from '../../shared/ui/Spinner';

/**
 * Full-page loading state: while GET /api/me/ confirms a stored session (so the login page never
 * flashes) and while the first page chunk loads.
 */
export function FullPageLoader({ label, kind }: { label?: string; kind?: 'session' | 'page-chunk' }) {
  const { t } = useTranslation();
  return (
    <main aria-busy="true" data-loading={kind ?? 'session'} className="flex min-h-dvh flex-col items-center justify-center gap-5 p-6">
      <Logo name={t('app.name')} />
      <div className="flex items-center gap-2.5 text-primary">
        <Spinner />
        <p role="status" className="text-body-md text-on-surface-variant">
          {label ?? t('boot.loading')}
        </p>
      </div>
    </main>
  );
}

/** Router `HydrateFallback`: the first lazy page is still loading. */
export function PageChunkLoader() {
  const { t } = useTranslation();
  return <FullPageLoader label={t('common.loading')} kind="page-chunk" />;
}
