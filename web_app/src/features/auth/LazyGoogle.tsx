import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../shared/ui/Button';
import { Skeleton } from '../../shared/ui/Skeleton';

export const loadGoogleChunk = () => import('./google/googleChunk');
type GoogleChunk = Awaited<ReturnType<typeof loadGoogleChunk>>;

/** What stands where Google's button will be: as tall as it, so nothing moves when it arrives. */
export const GooglePlaceholder = () => <Skeleton className="mx-auto h-10 w-full max-w-100" />;

/** Something of Google's did not load. */
export function GoogleRetry({ text, retrying, onRetry }: { text: string; retrying: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-center gap-x-2 text-center text-body-sm text-on-surface-variant">
      <span role="status">{text}</span>
      <Button size="sm" variant="ghost" loading={retrying} onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}

/** Our code around Google's button, loaded only where the button is shown. */
export function LazyGoogle({ children }: { children: (chunk: GoogleChunk) => ReactNode }) {
  const { t } = useTranslation();
  const [chunk, setChunk] = useState<GoogleChunk | null>(null);
  const [problem, setProblem] = useState<'failed' | 'retrying' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let here = true;
    loadGoogleChunk().then(
      (loaded) => here && setChunk(loaded),
      () => here && setProblem('failed'),
    );
    return () => {
      here = false;
    };
  }, [attempt]);

  if (chunk) return children(chunk);
  if (!problem) return <GooglePlaceholder />;
  const retry = () => {
    setProblem('retrying');
    setAttempt((n) => n + 1);
  };
  return <GoogleRetry text={t('errors.network')} retrying={problem === 'retrying'} onRetry={retry} />;
}
