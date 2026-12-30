import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { usePlace } from '../../shared/lib/usePlace';
import { isUuid } from '../../shared/lib/uuid';
import { Skeleton } from '../../shared/ui/Skeleton';
import { Count, ENTRY_CLASS, Filter, Filters, isolated, LOG_CLASS, Outcome, When } from './logParts';
import { oneOf, RESULTS, SERVICES, useStudentNames, useUploads, type StudentName, type UploadEntry } from './logs';
import { pageIn, Pages, useFirstPageIfGone } from './Pages';
import { CARD_CLASS, Loaded } from './parts';
import { useCan } from './permissions';
import { uploadProblemKey } from './reasons';

const LINK = 'rounded-sm text-primary hover:underline';

/** The files students uploaded, or tried to. The entries show at once; the names follow. */
export function UploadLog() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const page = pageIn(params);
  const asked = params.get('student');
  const student = asked && isUuid(asked) ? asked : undefined;
  const service = oneOf(SERVICES, params.get('service'));
  const status = oneOf(RESULTS, params.get('status'));
  const query = useUploads(page, { student_id: student, service, status });
  useFirstPageIfGone(page, query.error);
  const { data } = query;
  usePlace(!!data);
  const nameOf = useStudentNames([...(student ? [student] : []), ...(data?.results.map((entry) => entry.student_id) ?? [])]);
  const name = student && nameOf(student);
  return (
    <>
      {student && (
        <div className={`${CARD_CLASS} flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-6`}>
          <h2 className="min-w-0 text-body-lg font-medium text-on-surface [overflow-wrap:anywhere]">{name ? t('adminLogs.uploads.of', { name: isolated(name) }) : t('adminLogs.uploads.ofOne')}</h2>
          <Link to="/admin/logs?tab=uploads" className={`${LINK} py-1 text-label-lg`}>
            {t('adminLogs.uploads.everyone')}
          </Link>
        </div>
      )}
      <Filters>
        <Filter name="service" label={t('adminLogs.uploads.service')} value={service} options={SERVICES.map((one) => [one, t(`adminLogs.uploads.${one}`)])} />
        <Filter name="status" label={t('adminLogs.result')} value={status} options={[['SUCCESS', t('adminLogs.uploads.done')], ['FAILED', t('adminLogs.uploads.failed')]]} />
      </Filters>
      <Loaded query={query} can={useCan()('MAIN_ADMIN')}>
        <Count busy={query.isPlaceholderData}>{data?.count ? t('adminLogs.count', { number: data.count }) : t(data?.chosen ? 'adminLogs.noneFound' : 'adminLogs.none')}</Count>
        {!!data?.results.length && (
          <ul aria-label={t('adminLogs.tabs.uploads')} aria-busy={query.isPlaceholderData} className={LOG_CLASS}>
            {data.results.map((entry) => (
              <Entry key={entry.id} entry={entry} name={nameOf(entry.student_id)} />
            ))}
          </ul>
        )}
        <Pages count={data?.count} page={page} />
      </Loaded>
    </>
  );
}

/** "820 KB", "2.4 MB". */
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.0', '')} MB` : `${Math.ceil(bytes / 1024)} KB`);

function Entry({ entry, name }: { entry: UploadEntry; name: StudentName }) {
  const { t } = useTranslation();
  const good = entry.status === 'SUCCESS';
  return (
    <li className={ENTRY_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-body-lg text-on-surface [overflow-wrap:anywhere]">
          {entry.files.length
            ? entry.files.map((file, i) => (
                <p key={i}>
                  <bdi>{file.name}</bdi>{' '}
                  <bdi dir="ltr" className="text-body-sm whitespace-nowrap text-on-surface-variant">
                    {size(file.size)}
                  </bdi>
                </p>
              ))
            : t('adminLogs.uploads.noFile')}
        </div>
        <Outcome good={good}>{t(good ? 'adminLogs.uploads.done' : 'adminLogs.uploads.failed')}</Outcome>
      </div>
      {!good && <p className="text-body-md text-on-surface">{t(uploadProblemKey(entry.reason))}</p>}
      <p className="flex flex-wrap items-center gap-x-1.5 text-body-md text-on-surface-variant">
        <span>{t('adminLogs.uploads.student')}</span>
        {name ? (
          <Link to={`/admin/students/${entry.student_id}`} className={`${LINK} [overflow-wrap:anywhere]`}>
            <bdi>{name}</bdi>
          </Link>
        ) : name === undefined ? (
          <>
            <Skeleton className="h-4 w-28" />
            <span className="sr-only">{t('common.loading')}</span>
          </>
        ) : (
          <span>{t(name === null ? 'adminLogs.uploads.gone' : 'adminLogs.uploads.noName')}</span>
        )}
      </p>
      <p className="flex flex-wrap gap-x-4 text-body-sm text-on-surface-variant">
        <span>{t(`adminLogs.uploads.${oneOf(SERVICES, entry.service) ?? 'elsewhere'}`)}</span>
        <When at={entry.created_at} />
      </p>
    </li>
  );
}
