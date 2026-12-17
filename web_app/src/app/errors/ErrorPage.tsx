import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouteError } from 'react-router';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Logo } from '../../shared/ui/Logo';

/**
 * Full-page "something went wrong". Uses no router hooks and a plain <a>, so it also works
 * when the router itself failed. Also covers a lazy page chunk that failed to load
 * (e.g. after a deploy): reloading fetches the new files.
 */
export function ErrorPage() {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${t('errorPage.title')} | ${t('app.name')}`;
  }, [t]);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-6 py-5 md:px-10">
        <Logo name={t('app.name')} />
      </header>
      <main className="flex flex-1 items-start justify-center px-6 py-8 md:items-center">
        <div className="flex w-full max-w-md flex-col items-center gap-5 rounded-md border border-outline-variant bg-surface p-8 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-error-container text-on-error-container">
            <Icon name="error" size={24} />
          </span>
          <h1 className="font-headline text-headline-md text-on-surface">{t('errorPage.title')}</h1>
          <p className="text-body-md text-on-surface-variant">{t('errorPage.body')}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button icon="refresh" onClick={() => window.location.reload()}>
              {t('errorPage.reload')}
            </Button>
            <a
              href="/"
              className="inline-flex items-center gap-2 rounded-md px-4 py-2.5 text-label-lg text-primary hover:bg-surface-container"
            >
              <Icon name="home" size={18} />
              {t('errorPage.home')}
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}

/** Router `errorElement`: a render error or a failed lazy import in any route. */
export function RouteErrorPage() {
  const error = useRouteError();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorPage />;
}

/** Last line of defence around the providers and the router. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    return this.state.failed ? <ErrorPage /> : this.props.children;
  }
}
