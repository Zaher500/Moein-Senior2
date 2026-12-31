import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorText } from '../../i18n/useErrorText';
import { isApiError } from '../../shared/api/errors';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import { useSavedToast } from '../settings/settingsChunk';

/** The same width as the student's pages. */
export const PAGE_CLASS = 'mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6';
export const CARD_CLASS = 'rounded-md border border-outline-variant bg-surface';

export const isRefused = (error: unknown) => isApiError(error) && error.status === 403;

/** What went wrong, in the panel's words. */
export function useProblemText() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return (error: unknown): string => {
    if (isApiError(error)) {
      if (error.status === 403) return t('adminPanel.denied');
      if (error.status === 409) return t('adminPanel.inactiveNow');
      if (error.status === 400 && /^username or email already exists/i.test(error.message)) return t('adminPanel.taken');
    }
    return errorText(describeError(error));
  };
}

export function ActiveChip({ active }: { active: boolean }) {
  const { t } = useTranslation();
  return (
    <span
      data-active={active}
      className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-sm text-label-md text-on-surface-variant', !active && 'bg-surface-container-high px-2 py-0.5')}
    >
      {active && <Icon name="checkCircle" size={16} className="text-primary" />}
      {t(active ? 'adminPanel.active' : 'adminPanel.inactive')}
    </span>
  );
}

interface LoadedProps {
  query: { data: unknown; error: unknown; failureCount: number; isFetching: boolean; refetch: () => unknown };
  /** False: the server said no, or would. */
  can: boolean;
  /** Said when it does not load, in place of the general words. */
  down?: string;
  /** Already inside a card. */
  inCard?: boolean;
  children: ReactNode;
}

/** What a page shows until its data is there, or instead of it. */
export function Loaded({ query, can, down, inCard, children }: LoadedProps) {
  const { t } = useTranslation();
  const problem = useProblemText();
  if (!can) return <Banner tone="info">{t('adminPanel.denied')}</Banner>;
  if (query.data !== undefined) return children;
  if (query.error || query.failureCount > 0)
    return (
      <div className={cn(inCard && 'p-4 sm:px-6')}>
        <Banner
          tone="error"
          action={
            <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          {down ?? (query.error ? problem(query.error) : t('errors.serviceUnavailable'))}
        </Banner>
      </div>
    );
  return (
    <div aria-busy="true" className={cn(!inCard && CARD_CLASS, 'divide-y divide-outline-variant')}>
      <span role="status" className="sr-only">
        {t('common.loading')}
      </span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2.5 px-4 py-5 sm:px-6">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/** Deactivating asks first; reactivating does not. A refusal closes the question, so it is not sent twice. */
export function useSetActive({ name, kind, send, onChanged }: { name: string; kind: 'student' | 'admin'; send: (active: boolean) => Promise<unknown>; onChanged: (active: boolean) => void }) {
  const { t } = useTranslation();
  const problem = useProblemText();
  const toast = useToast();
  const { saved, saving } = useSavedToast();
  const [asking, setAsking] = useState(false);
  const change = useMutation({
    networkMode: 'always',
    mutationFn: send,
    onSuccess: (_answer, active) => {
      setAsking(false);
      onChanged(active);
      saved(t(active ? 'adminPanel.reactivated' : 'adminPanel.deactivated', { name }));
    },
    onError: (error, active) => {
      if (!active && !isRefused(error)) return; // said in the question
      setAsking(false);
      toast.show({ tone: 'error', message: problem(error) });
    },
  });
  return {
    busy: change.isPending,
    deactivate: () => {
      change.reset();
      setAsking(true);
    },
    reactivate: () => {
      saving();
      if (!change.isPending) change.mutate(true);
    },
    question: asking && (
      <ConfirmDialog
        title={t('adminPanel.deactivateTitle', { name })}
        confirmLabel={t('adminPanel.deactivate')}
        onConfirm={() => change.mutate(false)}
        onClose={() => setAsking(false)}
        busy={change.isPending}
        error={change.error && !change.isPending ? problem(change.error) : null}
      >
        {t(`adminPanel.${kind}Deactivate`)}
      </ConfirmDialog>
    ),
  };
}
