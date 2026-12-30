import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { formatLongDate, formatTime } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import { Spinner } from '../../shared/ui/Spinner';
import { CARD_CLASS } from './parts';

export const LOG_CLASS = cn(CARD_CLASS, 'divide-y divide-outline-variant');
export const ENTRY_CLASS = 'flex flex-col gap-1.5 px-4 py-4 sm:px-6';

/** A name inside a sentence: its letters do not turn the sentence around. */
export const isolated = (name: string) => `\u2068${name}\u2069`;

/** One choice in the address. Another choice starts at the first page again. */
export function Filter<T extends string>({ name, label, value, options }: { name: string; label: string; value: T | undefined; options: ReadonlyArray<readonly [T, string]> }) {
  const { t } = useTranslation();
  const id = useId();
  const [params, setParams] = useSearchParams();
  const choose = (next: string) => {
    const to = new URLSearchParams(params);
    if (next) to.set(name, next);
    else to.delete(name);
    to.delete('page');
    setParams(to, { replace: true });
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5 sm:w-64">
      <label htmlFor={id} className="text-label-md text-on-surface">
        {label}
      </label>
      <div className="relative flex items-center">
        <select
          id={id}
          value={value ?? ''}
          onChange={(event) => choose(event.target.value)}
          className={cn(
            'min-h-11 w-full cursor-pointer appearance-none truncate rounded-md border ps-3 pe-9 text-body-md transition-colors duration-(--motion-state) focus:border-primary',
            value ? 'border-primary bg-primary-container text-on-primary-container' : 'border-outline bg-surface text-on-surface',
          )}
        >
          <option value="" className="bg-surface text-on-surface">
            {t('adminLogs.all')}
          </option>
          {options.map(([key, text]) => (
            <option key={key} value={key} className="bg-surface text-on-surface">
              {text}
            </option>
          ))}
        </select>
        <Icon name="expandMore" size={20} className={cn('pointer-events-none absolute end-2.5', value ? 'text-on-primary-container' : 'text-on-surface-variant')} />
      </div>
    </div>
  );
}

/** The choices above a log. */
export const Filters = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3 sm:flex">{children}</div>;

export function When({ at }: { at: string }) {
  const { t, i18n } = useTranslation();
  return <time dateTime={at}>{t('adminLogs.when', { date: formatLongDate(at, i18n.language), time: formatTime(Date.parse(at), i18n.language) })}</time>;
}

export const Outcome = ({ good, children }: { good: boolean; children: ReactNode }) => (
  <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-sm text-label-md text-on-surface-variant', !good && 'bg-error-container px-2 py-0.5 text-on-error-container')}>
    {good && <Icon name="checkCircle" size={16} className="text-primary" />}
    {children}
  </span>
);

/** How many there are; the wheel turns while another page or choice loads. */
export const Count = ({ busy, children }: { busy?: boolean; children: ReactNode }) => (
  <div className="flex items-center gap-2 text-body-md text-on-surface-variant">
    <p role="status">{children}</p>
    <span className="flex h-5 items-center text-primary">{busy && <Spinner />}</span>
  </div>
);
