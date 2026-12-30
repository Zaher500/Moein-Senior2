import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { isApiError } from '../../shared/api/errors';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { usePlace } from '../../shared/lib/usePlace';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import { Spinner } from '../../shared/ui/Spinner';
import { PAGE_SIZE, type Student } from './api';
import { ActiveChip, CARD_CLASS, Loaded, PAGE_CLASS } from './parts';
import { useCan } from './permissions';
import { useStudents } from './queries';

const TYPING_MS = 400;

/** /admin/students. The search and the page are in the address (?q=, ?page=), so Back returns to them. */
export function StudentsPage() {
  const { t } = useTranslation();
  const can = useCan()('VIEW_STUDENTS');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const query = useStudents(page, search);
  const { data } = query;
  usePlace(!!data);
  const enter = useContentEnter(!!data);
  const pages = Math.max(1, Math.ceil((data?.count ?? 0) / PAGE_SIZE));

  // A page that is no longer there (404 "Invalid page"): the first one.
  const gone = page > 1 && isApiError(query.error) && query.error.status === 404;
  useEffect(() => {
    if (gone) setParams(search ? { q: search } : {}, { replace: true });
  }, [gone, search, setParams]);

  const goTo = (next: number) => {
    setParams({ ...(search && { q: search }), ...(next > 1 && { page: String(next) }) });
    window.scrollTo({ top: 0 });
  };

  return (
    <div className={PAGE_CLASS}>
      {can && <SearchBox search={search} busy={query.isPlaceholderData} onSearch={(next) => setParams(next ? { q: next } : {}, { replace: true })} />}
      <Loaded query={query} can={can}>
        <p role="status" className="text-body-md text-on-surface-variant">
          {data?.count ? t(data.search ? 'adminPanel.students.found' : 'adminPanel.students.count', { number: data.count }) : data?.search ? t('adminPanel.students.noneFound', { search: data.search }) : t('adminPanel.students.none')}
        </p>
        {!!data?.results.length && (
          <ul aria-label={t('admin.students')} aria-busy={query.isPlaceholderData} className={cn(CARD_CLASS, 'divide-y divide-outline-variant', enter)}>
            {data.results.map((student) => (
              <StudentRow key={student.student_id} student={student} from={params.toString()} />
            ))}
          </ul>
        )}
        {pages > 1 && (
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
        )}
      </Loaded>
    </div>
  );
}

/** Searches once the typing has stopped. */
function SearchBox({ search, busy, onSearch }: { search: string; busy: boolean; onSearch: (search: string) => void }) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState(search);
  // The address changed without this box (Back, the menu): it shows what is searched for.
  const [seen, setSeen] = useState(search);
  const [sent, setSent] = useState(search);
  if (search !== seen) {
    setSeen(search);
    if (search !== sent) setTyped(search);
    setSent(search);
  }
  const send = (next: string) => {
    if (next === search) return;
    setSent(next);
    onSearch(next);
  };
  useEffect(() => {
    const next = typed.trim();
    if (next === search) return;
    const timer = setTimeout(() => send(next), TYPING_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only typing starts the wait
  }, [typed, search]);
  return (
    <search className="relative flex items-center">
      <Icon name="search" className="pointer-events-none absolute start-3 text-on-surface-variant" />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={t('adminPanel.students.search')}
        placeholder={t('adminPanel.students.search')}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setTyped('');
          if (event.key === 'Enter') send(typed.trim());
        }}
        className="min-h-11 w-full truncate rounded-md border border-outline bg-surface ps-10 pe-11 text-body-md text-on-surface transition-colors duration-(--motion-state) placeholder:text-on-surface-variant focus:border-primary"
      />
      {busy ? (
        <span className="absolute end-3 text-primary">
          <Spinner />
        </span>
      ) : (
        typed && (
          <button
            type="button"
            onClick={(event) => {
              setTyped('');
              send('');
              event.currentTarget.parentElement?.querySelector('input')?.focus();
            }}
            aria-label={t('adminPanel.students.clear')}
            className="absolute end-0 inline-flex size-11 items-center justify-center rounded-md text-on-surface-variant hover:text-on-surface"
          >
            <Icon name="close" size={18} />
          </button>
        )
      )}
    </search>
  );
}

/** The whole row opens the student: the link is stretched over it. */
function StudentRow({ student, from }: { student: Student; from: string }) {
  const { t, i18n } = useTranslation();
  return (
    <li className="group relative flex items-center gap-4 px-4 py-3.5 transition-colors duration-(--motion-state) hover:bg-surface-container-low sm:px-6">
      <div className="min-w-0 flex-1">
        <Link
          to={`/admin/students/${student.student_id}`}
          state={{ from }}
          className="flex max-w-full text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
        >
          <NameText>{student.username}</NameText>
        </Link>
        <span dir="ltr" className="block truncate-text text-body-sm text-on-surface-variant text-align-match-parent">
          {student.email}
        </span>
      </div>
      <span className="hidden w-52 text-body-sm text-on-surface-variant md:block">{t('adminPanel.students.joined', { date: formatLongDate(student.created_at, i18n.language) })}</span>
      <span className="flex w-20 justify-end">
        <ActiveChip active={student.is_active} />
      </span>
    </li>
  );
}
