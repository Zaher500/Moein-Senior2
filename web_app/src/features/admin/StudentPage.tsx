import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { useCurrentUser } from '../auth/guards';
import { editStudent, setStudentActive, type Student } from './api';
import { EditPersonDialog } from './EditPersonDialog';
import { ActiveChip, CARD_CLASS, Loaded, useSetActive } from './parts';
import { useCan } from './permissions';
import { useRefresh, useStudent } from './queries';
import { StudentCourses } from './StudentCourses';

/** /admin/students/:studentId */
export function StudentPage() {
  const { t } = useTranslation();
  const { studentId = '' } = useParams();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const can = useCan()('VIEW_STUDENTS');
  const query = useStudent(studentId);
  const enter = useContentEnter(!!query.data);
  const gone = isApiError(query.error) && query.error.status === 404;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link to={`/admin/students${from ? `?${from}` : ''}`} className="inline-flex items-center gap-1.5 self-start rounded-sm py-1 text-label-lg text-primary hover:underline">
        <Icon name="arrowBack" size={18} />
        {t('adminPanel.student.back')}
      </Link>
      {gone ? (
        <p className="py-8 text-center text-body-lg text-on-surface-variant">{t('adminPanel.student.notFound')}</p>
      ) : (
        <Loaded query={query} can={can}>
          {query.data && (
            <div className={cn('flex flex-col gap-6', enter)}>
              <Details student={query.data} />
              <StudentCourses studentId={query.data.student_id} from={from} />
            </div>
          )}
        </Loaded>
      )}
    </div>
  );
}

function Details({ student }: { student: Student }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const { user } = useCurrentUser();
  const refresh = useRefresh();
  const [editing, setEditing] = useState(false);
  const { student_id: id, username, email, phone, is_active: active } = student;
  const activity = useSetActive({
    name: username,
    kind: 'student',
    send: (next) => setStudentActive(id, next),
    onChanged: (next) => refresh.student(id, { is_active: next }),
  });
  return (
    <>
      <section aria-labelledby="student-name" className={CARD_CLASS}>
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant px-4 py-4 sm:px-6">
          <h2 id="student-name" dir="auto" className="min-w-0 font-headline text-headline-sm text-on-surface [overflow-wrap:anywhere]">
            {username}
          </h2>
          {can('EDIT_STUDENTS') && (
            <Button variant="secondary" icon="edit" disabled={!active} aria-describedby={active ? undefined : 'student-inactive'} onClick={() => setEditing(true)} className="min-h-11">
              {t('settings.edit')}
            </Button>
          )}
        </header>
        <dl className="divide-y divide-outline-variant">
          <Fact name={t('auth.signup.email')}>
            <bdi dir="ltr">{email}</bdi>
          </Fact>
          <Fact name={t('auth.signup.phone')}>{phone ? <bdi dir="ltr">{phone}</bdi> : t('adminPanel.student.noPhone')}</Fact>
          <Fact name={t('adminPanel.student.joined')}>{formatLongDate(student.created_at, i18n.language)}</Fact>
          <Fact name={t('adminPanel.state')}>
            <ActiveChip active={active} />
          </Fact>
          {user.role === 'MAIN_ADMIN' && (
            <Fact name={t('adminPanel.student.uploads')}>
              <Link to={`/admin/logs?tab=uploads&student=${id}`} className="rounded-sm text-label-lg text-primary hover:underline">
                {t('adminPanel.student.uploadsLink')}
              </Link>
            </Fact>
          )}
        </dl>
      </section>
      {(can('DELETE_STUDENTS') || !active) && (
        <section aria-label={t('adminPanel.state')} className={cn(CARD_CLASS, 'flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6')}>
          <p id={active ? undefined : 'student-inactive'} className="min-w-0 flex-1 basis-60 text-body-md text-on-surface-variant">
            {t(active ? 'adminPanel.student.activeNote' : 'adminPanel.student.inactiveNote')}
          </p>
          {can('DELETE_STUDENTS') &&
            (active ? (
              <Button variant="dangerOutline" onClick={activity.deactivate} className="min-h-11">
                {t('adminPanel.deactivate')}
              </Button>
            ) : (
              <Button loading={activity.busy} onClick={activity.reactivate} className="min-h-11">
                {t('adminPanel.reactivate')}
              </Button>
            ))}
        </section>
      )}
      {activity.question}
      {editing && (
        <EditPersonDialog
          title={t('adminPanel.student.edit')}
          saved={{ username, email, phone: phone ?? '' }}
          send={(changes) => editStudent(id, changes)}
          onSaved={(changes) => refresh.student(id, changes)}
          onFailed={(error) => isApiError(error) && error.status === 409 && refresh.student(id, { is_active: false })}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-col px-4 py-3 sm:flex-row sm:gap-4 sm:px-6">
    <dt className="shrink-0 text-label-lg text-on-surface sm:w-44">{name}</dt>
    <dd className="min-w-0 text-body-md text-on-surface-variant [overflow-wrap:anywhere]">{children}</dd>
  </div>
);
