import { useTranslation } from 'react-i18next';
import { signOut } from '../../features/auth/session';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Logo } from '../../shared/ui/Logo';

/**
 * GET /api/me/ failed with something other than 401 (Account or gateway down, 503, network).
 * The session is kept: this is not a logout.
 */
export function ServiceUnavailable({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-6">
      <Logo name={t('app.name')} />
      <div className="flex w-full max-w-md flex-col gap-5 rounded-md border border-outline-variant bg-surface p-8">
        <h1 className="font-headline text-headline-md text-on-surface">{t('boot.unavailableTitle')}</h1>
        <Banner tone="warning">{t('boot.unavailableBody')}</Banner>
        <div className="flex flex-wrap gap-3">
          <Button icon="refresh" loading={retrying} onClick={onRetry}>
            {t('common.retry')}
          </Button>
          <Button variant="ghost" icon="logout" onClick={() => signOut('manual')}>
            {t('auth.logout')}
          </Button>
        </div>
      </div>
    </main>
  );
}
