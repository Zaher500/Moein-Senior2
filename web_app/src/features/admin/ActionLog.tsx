import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { usePlace } from '../../shared/lib/usePlace';
import { Fold } from '../../shared/ui/Fold';
import { Icon } from '../../shared/ui/Icon';
import { cn } from '../../shared/lib/cn';
import { Count, ENTRY_CLASS, Filter, Filters, isolated, LOG_CLASS, Outcome, When } from './logParts';
import { ACTIONS, oneOf, RESULTS, useActions, type ActionEntry } from './logs';
import { pageIn, Pages, useFirstPageIfGone } from './Pages';
import { Loaded } from './parts';
import { isPermission, PERMISSIONS, useCan } from './permissions';
import { refusalKey } from './reasons';

const LINK = 'rounded-sm py-1 text-label-lg text-primary hover:underline';

/** What admins did, and what they were refused. */
export function ActionLog() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const page = pageIn(params);
  const action = oneOf(ACTIONS, params.get('action'));
  const status = oneOf(RESULTS, params.get('status'));
  const query = useActions(page, { action, status });
  useFirstPageIfGone(page, query.error);
  const { data } = query;
  const place = usePlace(!!data);
  return (
    <>
      <Filters>
        <Filter name="action" label={t('adminLogs.action')} value={action} options={ACTIONS.map((one) => [one, t(`adminLogs.actions.${one}`)])} />
        <Filter name="status" label={t('adminLogs.result')} value={status} options={[['SUCCESS', t('adminLogs.done')], ['FAILED', t('adminLogs.refused')]]} />
      </Filters>
      <Loaded query={query} can={useCan()('MAIN_ADMIN')}>
        <Count busy={query.isPlaceholderData}>{data?.count ? t('adminLogs.count', { number: data.count }) : t(data?.chosen ? 'adminLogs.noneFound' : 'adminLogs.none')}</Count>
        {!!data?.results.length && (
          <ul aria-label={t('adminLogs.tabs.actions')} aria-busy={query.isPlaceholderData} className={LOG_CLASS}>
            {data.results.map((entry) => (
              <Entry key={entry.id} entry={entry} open={place.isOpen(String(entry.id))} onToggle={() => place.toggle(String(entry.id))} />
            ))}
          </ul>
        )}
        <Pages count={data?.count} page={page} />
      </Loaded>
    </>
  );
}

/** "Edit a student" inside "Sami tried to …". */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** What a field is now, or was when there is no "now" (deleted). */
const valueIn = ({ changes }: ActionEntry, field: string) => [changes[field]?.after, changes[field]?.before].find((value): value is string => typeof value === 'string' && !!value);

function useSentence() {
  const { t } = useTranslation();
  return (entry: ActionEntry) => {
    const { action, status, actor_username } = entry;
    const known = oneOf(ACTIONS, action);
    const name = isolated(actor_username);
    if (status === 'FAILED') return t('adminLogs.tried', { name, what: lowerFirst(t(known ? `adminLogs.actions.${known}` : 'adminLogs.something')) });
    const target = entry.target_username ?? valueIn(entry, 'lecture_name') ?? valueIn(entry, 'course_name') ?? '';
    if (known === 'EDIT_COURSE' && !target) return t('adminLogs.editedCourse', { name }); // only the teacher
    return known ? t(`adminLogs.sentences.${known}`, { name, target: isolated(target) }) : t('adminLogs.did', { name });
  };
}

function Entry({ entry, open, onToggle }: { entry: ActionEntry; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const sentence = useSentence();
  const good = entry.status === 'SUCCESS';
  const changes = FIELDS.filter((field) => entry.changes[field]);
  const student = (entry.target_type === 'STUDENT' && entry.target_id) || valueIn(entry, 'student_id');
  const id = `log-${entry.id}`;
  return (
    <li className={ENTRY_CLASS}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-body-lg text-on-surface [overflow-wrap:anywhere]">{sentence(entry)}</p>
        <Outcome good={good}>{t(good ? 'adminLogs.done' : 'adminLogs.refused')}</Outcome>
      </div>
      {!good && <p className="text-body-md text-on-surface">{t(refusalKey(entry.reason))}</p>}
      <p className="text-body-sm text-on-surface-variant">
        <When at={entry.created_at} />
      </p>
      {(changes.length > 0 || student) && (
        <div className="flex flex-wrap items-center gap-x-5">
          {changes.length > 0 && (
            <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className={cn(LINK, 'inline-flex items-center gap-1')}>
              {t('adminLogs.details')}
              <Icon name="expandMore" size={18} className={cn('transition-transform duration-(--motion-state)', open && 'rotate-180')} />
            </button>
          )}
          {student && (
            <Link to={`/admin/students/${student}`} className={LINK}>
              {t('adminLogs.openStudent')}
            </Link>
          )}
        </div>
      )}
      {changes.length > 0 && (
        <Fold id={id} open={open}>
          <dl className="flex flex-col gap-3 rounded-md bg-surface-container-low p-4">
            {changes.map((field) => (
              <Change key={field} field={field} {...entry.changes[field]} only={/^CREATE_/.test(entry.action) ? 'after' : /^DELETE_/.test(entry.action) ? 'before' : undefined} />
            ))}
          </dl>
        </Fold>
      )}
    </li>
  );
}

const FIELDS = ['username', 'email', 'phone', 'role', 'is_active', 'must_change_password', 'permissions', 'course_name', 'course_teacher', 'lecture_name'] as const;
type Field = (typeof FIELDS)[number];

/** `only`: what is new has nothing before, and what was deleted nothing after. */
function Change({ field, before, after, only }: { field: Field; before: unknown; after: unknown; only?: 'before' | 'after' }) {
  const { t } = useTranslation();
  const text = (value: unknown): string => {
    if (field === 'permissions') {
      const codes = Array.isArray(value) ? value.filter((code): code is string => typeof code === 'string') : [];
      const names = PERMISSIONS.filter((code) => codes.includes(code)).map((code) => t(`adminPanel.permissions.${code}`));
      if (codes.some((code) => !isPermission(code))) names.push('…');
      return names.length ? names.join(t('adminPanel.permissions.comma')) : t('adminPanel.permissions.none');
    }
    if (field === 'is_active') return t(value ? 'adminPanel.active' : 'adminPanel.inactive');
    if (field === 'must_change_password') return t(value ? 'adminLogs.yes' : 'adminLogs.no');
    if (field === 'role') return t(`adminLogs.roles.${oneOf(['STUDENT', 'ADMIN', 'MAIN_ADMIN'], String(value)) ?? 'ADMIN'}`);
    return typeof value === 'string' && value ? value : t('adminLogs.empty');
  };
  const part = (label: 'before' | 'after', value: unknown) => (
    <dd className="text-body-md text-on-surface-variant [overflow-wrap:anywhere]">
      {!only && <span className="text-on-surface">{t(`adminLogs.${label}`)} </span>}
      <bdi>{text(value)}</bdi>
    </dd>
  );
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-label-lg text-on-surface">{t(`adminLogs.fields.${field}`)}</dt>
      {only !== 'after' && part('before', before)}
      {only !== 'before' && part('after', after)}
    </div>
  );
}
