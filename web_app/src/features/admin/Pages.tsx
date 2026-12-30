import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { isApiError } from '../../shared/api/errors';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { PAGE_SIZE } from './api';

/** The page in the address (?page=). The first one is not written there. */
export const pageIn = (params: URLSearchParams) => Math.max(1, Math.floor(Number(params.get('page'))) || 1);

/** A page that is no longer there (404 "Invalid page"): the first one. */
export function useFirstPageIfGone(page: number, error: unknown) {
  const [, setParams] = useSearchParams();
  const gone = page > 1 && isApiError(error) && error.status === 404;
  useEffect(() => {
    if (gone) setParams((now) => without(now, 'page'), { replace: true });
  }, [gone, setParams]);
}

function without(params: URLSearchParams, name: string) {
  const next = new URLSearchParams(params);
  next.delete(name);
  return next;
}

/** By number: the addresses in the answer are the service's own. */
export function Pages({ count = 0, page }: { count?: number; page: number }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const pages = Math.ceil(count / PAGE_SIZE);
  if (pages <= 1) return null;
  const goTo = (to: number) => {
    const next = without(params, 'page');
    if (to > 1) next.set('page', String(to));
    setParams(next);
    window.scrollTo({ top: 0 });
  };
  return (
    <nav aria-label={t('adminPanel.pages')} className="flex items-center justify-center gap-3">
      <Button variant="secondary" disabled={page <= 1} onClick={() => goTo(page - 1)} className="min-h-11">
        <Icon name="chevronLeft" />
        {t('adminPanel.previous')}
      </Button>
      <span aria-live="polite" className="text-body-md text-on-surface">
        {t('adminPanel.page', { page, pages })}
      </span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => goTo(page + 1)} className="min-h-11">
        {t('adminPanel.next')}
        <Icon name="chevronRight" />
      </Button>
    </nav>
  );
}
