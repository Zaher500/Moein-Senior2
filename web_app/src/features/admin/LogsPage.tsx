import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { ActionLog } from './ActionLog';
import { FailedCodes } from './FailedCodes';
import { oneOf } from './logs';
import { PAGE_CLASS } from './parts';
import { UploadLog } from './UploadLog';

const TABS = ['actions', 'uploads', 'codes'] as const;
const PANELS = { actions: ActionLog, uploads: UploadLog, codes: FailedCodes };

/** /admin/logs, for the main admin only. The tab, its filters and its page are in the address. */
export function LogsPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = oneOf(TABS, params.get('tab')) ?? 'actions';
  const list = useRef<HTMLDivElement>(null);
  const open = (next: (typeof TABS)[number]) => next !== tab && setParams(next === 'actions' ? {} : { tab: next });
  const onKeyDown = (event: KeyboardEvent) => {
    const at = TABS.indexOf(tab);
    const forward = i18n.dir() === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? (at + (event.key === forward ? 1 : -1) + TABS.length) % TABS.length : -1;
    if (to < 0) return;
    event.preventDefault();
    open(TABS[to]);
    list.current?.querySelector<HTMLElement>(`#log-tab-${TABS[to]}`)?.focus();
  };
  const Panel = PANELS[tab];
  return (
    <div className={PAGE_CLASS}>
      <div ref={list} role="tablist" aria-label={t('adminLogs.tabs.label')} onKeyDown={onKeyDown} className="flex border-b border-outline-variant">
        {TABS.map((name) => (
          <button
            key={name}
            id={`log-tab-${name}`}
            type="button"
            role="tab"
            aria-selected={tab === name}
            aria-controls="log"
            tabIndex={tab === name ? 0 : -1}
            onClick={() => open(name)}
            className={cn(
              'relative min-h-12 rounded-sm px-2 text-label-lg -outline-offset-2 transition-colors duration-(--motion-state) after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:bg-primary after:transition-opacity after:duration-(--motion-state) max-sm:flex-1 sm:px-4 sm:after:inset-x-4',
              tab === name ? 'text-primary' : 'text-on-surface-variant after:opacity-0 hover:text-on-surface',
            )}
          >
            {t(`adminLogs.tabs.${name}`)}
          </button>
        ))}
      </div>
      <div key={tab} id="log" role="tabpanel" aria-labelledby={`log-tab-${tab}`} className="content-enter flex flex-col gap-4 sm:gap-6">
        <Panel />
      </div>
    </div>
  );
}
