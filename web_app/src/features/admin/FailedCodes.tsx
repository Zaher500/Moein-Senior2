import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { usePlace } from '../../shared/lib/usePlace';
import { Count, ENTRY_CLASS, Filter, Filters, LOG_CLASS, When } from './logParts';
import { oneOf, PURPOSES, useFailedCodes } from './logs';
import { isRefused, Loaded } from './parts';
import { codeProblemKey } from './reasons';

/** Codes that were not delivered: the last 50. The choice works on these only. */
export function FailedCodes() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const purpose = oneOf(PURPOSES, params.get('purpose'));
  const query = useFailedCodes();
  const { data } = query;
  usePlace(!!data);
  const shown = data?.filter((code) => !purpose || code.purpose === purpose) ?? [];
  return (
    <Loaded query={query} can={!isRefused(query.error)} down={t('adminLogs.codes.down')}>
      {!!data?.length && (
        <Filters>
          <Filter name="purpose" label={t('adminLogs.codes.purpose')} value={purpose} options={PURPOSES.map((one) => [one, t(`adminLogs.codes.${one}`)])} />
        </Filters>
      )}
      <Count>{shown.length ? t('adminLogs.codes.last') : t(data?.length ? 'adminLogs.codes.noneFound' : 'adminLogs.codes.none')}</Count>
      {shown.length > 0 && (
        <ul aria-label={t('adminLogs.tabs.codes')} className={LOG_CLASS}>
          {shown.map((code) => (
            <li key={code.id} className={ENTRY_CLASS}>
              <p className="text-body-lg text-on-surface [overflow-wrap:anywhere]">
                <bdi dir="ltr">{code.email}</bdi>
              </p>
              <p className="text-body-md text-on-surface">{t(codeProblemKey(code.failure_reason))}</p>
              <p className="flex flex-wrap gap-x-4 text-body-sm text-on-surface-variant">
                <span>{t(`adminLogs.codes.${oneOf(PURPOSES, code.purpose) ?? 'unknown'}`)}</span>
                <When at={code.failed_at} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}
