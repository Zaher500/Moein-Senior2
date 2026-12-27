import { useQueries } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router';
import { useErrorText } from '../../i18n/useErrorText';
import { describeError } from '../../shared/api/messages';
import { cn } from '../../shared/lib/cn';
import { afterInAppNavigation, useContentEnter } from '../../shared/lib/usePageEnter';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { MyQuiz } from './api';
import type { QuizFormStart } from './CreateQuizForm';
import { DeleteQuizDialog } from './DeleteQuizDialog';
import type { QuizFormState } from './PreparingPage';
import { namesQuery, useCourseNames, useInProgressRows, useMyQuizzes } from './queries';
import { quizDeletes } from './quizDeletes';
import { CARD_CLASS, QUIZ_PAGE_CLASS } from './QuizFrame';
import { choiceOf, DELETED, FROM_FILES, matches, plain, type Names } from './quizFilter';
import { QuizFilters, type CourseChoice } from './QuizFilters';
import { MAX_PAGES, rowOf, rowOfAttempt, sectionOf, SECTIONS, sectionsOf, withoutRepeats, type QuizRow, type Section } from './quizLists';
import { QuizListRow } from './QuizListRow';
import { useSectionMotion } from './sectionMotion';

type Forms = typeof import('./forms');
let forms: Forms | null = null;
export const loadForms = async () => (forms ??= await import('./forms'));
const preloadForms = () => void loadForms().catch(() => {});

/** More than these in a section are behind a button. */
const SHOWN = 5;
const FIRST_DRAWN = 8;
/** The other pages wait until the first one is on the screen. */
const NEXT_PAGE_MS = 250;
/** With fewer quizzes there is nothing to search. */
const FILTER_FROM = 9;

/** The sections that were opened completely, for coming back to the same place. */
let openedBefore: readonly Section[] = [];

/** Names of the lectures and courses the quizzes are from: they come after the rows, on a line that is there already. */
function useNames(pages: MyQuiz[][] | undefined, rows: QuizRow[] | undefined) {
  const seen = new Set(pages?.flatMap((quizzes) => quizzes.map((quiz) => quiz.lecture_id)));
  const others = rows?.filter((row) => row.lectureId && !seen.has(row.lectureId)).map((row) => ({ lecture_id: row.lectureId ?? null })) ?? [];
  const lectures = useQueries({
    queries: [...(pages ?? []), others].flatMap((quizzes) => namesQuery(quizzes) ?? []),
    combine: (results) => ({
      names: new Map(results.flatMap((result) => result.data?.lectures.map((lecture) => [lecture.lecture_id, lecture] as const) ?? [])),
      isPending: results.some((result) => result.isPending),
    }),
  });
  const courses = useCourseNames(true); // with the quizzes, not after them
  return {
    names: { lectures: lectures.names, courses: courses.data && new Map(courses.data.map((course) => [course.course_id, course.course_name])) } satisfies Names,
    isPending: lectures.isPending || courses.isPending,
  };
}

/** The courses the quizzes are from, those the student has first. */
function choicesOf(rows: readonly QuizRow[], chosen: string, names: Names, words: Record<typeof FROM_FILES | typeof DELETED, string>): CourseChoice[] {
  const found = new Map<string, string | undefined>();
  for (const row of rows) {
    const id = choiceOf(row, names);
    found.set(id, found.get(id) ?? names.courses?.get(id) ?? names.lectures.get(row.lectureId ?? '')?.course_name);
  }
  if (chosen && !found.has(chosen)) found.set(chosen, names.courses?.get(chosen));
  const last = [DELETED, FROM_FILES] as const;
  const courses = [...(names.courses?.keys() ?? []), ...found.keys()].filter((id, index, all) => all.indexOf(id) === index && found.has(id) && !last.some((other) => other === id));
  return [...courses.map((id) => ({ id, name: found.get(id) ?? '…' })), ...last.filter((id) => found.has(id)).map((id) => ({ id, name: words[id] }))];
}

/** What is drawn of each section, up to `most` rows in all. */
function inSight(sections: Record<Section, QuizRow[]>, opened: readonly Section[], most: number) {
  let left = most;
  return SECTIONS.flatMap((section) => {
    const all = sections[section];
    const shown = all.slice(0, Math.min(left, opened.includes(section) ? all.length : SHOWN));
    left -= shown.length;
    return shown.length ? [{ section, shown, total: all.length }] : [];
  });
}

/** /quizzes: every quiz once, by its state. What waits for the student comes first. The h1 is in the shell header. */
export function QuizzesPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const quizzes = useMyQuizzes();
  const inProgress = useInProgressRows();
  const hidden = useSyncExternalStore(quizDeletes.subscribe, quizDeletes.getSnapshot);
  const { data } = quizzes;
  // Both, or the top of the page would move when the second one comes. Without it: what the list itself knows.
  const settled = !!data && !inProgress.isPending;
  const rows = useMemo(() => {
    if (!settled) return undefined;
    const listed = data.pages.flatMap((page) => page.quizzes.map(rowOf));
    const older = (inProgress.data ?? []).filter((attempt) => attempt.answered_questions).map(rowOfAttempt);
    // The list says more about a quiz than the attempt does, so it wins.
    return withoutRepeats([...listed, ...older.filter((row) => !listed.some((other) => other.quizId === row.quizId))]).filter((row) => !hidden.has(row.quizId));
  }, [settled, data, inProgress.data, hidden]);
  const { names, isPending: namesPending } = useNames(
    data?.pages.map((page) => page.quizzes),
    rows,
  );

  // The other pages come by themselves, one after the other, behind the first view.
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = quizzes;
  const tooMany = hasNextPage && (data?.pages.length ?? 0) > MAX_PAGES;
  const loadNext = settled && hasNextPage && !tooMany && !isFetching && !isFetchNextPageError;
  useEffect(() => {
    if (!loadNext) return;
    const timer = setTimeout(() => void fetchNextPage(), NEXT_PAGE_MS);
    return () => clearTimeout(timer);
  }, [loadNext, fetchNextPage]);

  // The filter is kept in the address: for coming back, and for a refresh.
  const [params, setParams] = useSearchParams();
  const inAddress = { q: params.get('q') ?? '', course: params.get('course') ?? '' };
  const address = JSON.stringify(inAddress);
  // The address follows a moment later: from here both change in the same frame.
  const [{ q: typed, course: wantedCourse }, setFilter] = useState(inAddress);
  const written = useRef(address);
  useEffect(() => {
    if (address === written.current) return;
    written.current = address; // by the menu, for example
    setFilter(JSON.parse(address) as { q: string; course: string });
  }, [address]);
  const filterBy = (q: string, course: string) => {
    written.current = JSON.stringify({ q, course });
    setFilter({ q, course });
    setParams({ ...(course && { course }), ...(q && { q }) }, { replace: true });
  };
  const course = names.courses && wantedCourse && wantedCourse !== FROM_FILES && !names.courses.has(wantedCourse) ? DELETED : wantedCourse;
  const words = plain(typed);
  const filtering = !!words || !!course;
  const found = rows?.filter((row) => (!course || choiceOf(row, names) === course) && matches(row, words, names));
  const looking = filtering && !found?.length && (namesPending || (hasNextPage && !tooMany && !isFetchNextPageError));
  const choices = choicesOf(rows ?? [], course, names, { [FROM_FILES]: t('quiz.filter.files'), [DELETED]: t('quiz.filter.deleted') });
  const searchField = useRef<HTMLInputElement>(null);

  const comingBack = useNavigationType() === 'POP' && afterInAppNavigation();
  const sections = found && sectionsOf(found);
  const [opened, setOpened] = useState<readonly Section[]>(comingBack ? openedBefore : []);
  useEffect(() => {
    openedBefore = opened;
  }, [opened]);
  // First what fits on a screen, then at once the others below it: many rows in one go hold up a slow phone.
  const drawAll = useDeferredValue(settled);
  const body = useRef<HTMLDivElement>(null);
  useSectionMotion(body, new Map(rows?.map((row) => [row.quizId, sectionOf(row)])));
  const enter = useContentEnter(settled);

  // Asked for by the page of a quiz ("choose another file"). Used once: Back does not open it again.
  const { state, pathname } = useLocation();
  const navigate = useNavigate();
  const asked = (state as QuizFormState | null)?.createQuiz;
  const toast = useToast();
  const [form, setForm] = useState<{ start: QuizFormStart; Dialog: Forms['NewQuizDialog'] } | null>(null);
  const [opening, setOpening] = useState(false);
  const show = (start: QuizFormStart) =>
    loadForms().then(
      ({ NewQuizDialog }) => {
        setForm({ start, Dialog: NewQuizDialog });
        setOpening(false); // together with the form: the focus comes back to the button
      },
      () => {
        toast.show({ tone: 'error', message: t('lecture.quiz.openFailed') });
        setOpening(false);
      },
    );
  const openForm = () => {
    setOpening(true);
    void show({});
  };
  const openAsked = useEffectEvent((start: QuizFormStart) => void show(start));
  useEffect(() => {
    if (!asked) return;
    openAsked(asked);
    void navigate(pathname, { replace: true, state: null });
  }, [asked, pathname, navigate]);
  // Ready before it is pressed, but well after the list, which must not wait for it on a slow connection.
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(preloadForms, 1_500);
    return () => clearTimeout(timer);
  }, [settled]);

  const [deleting, setDeleting] = useState<QuizRow | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const count = filtering ? (found?.length ?? 0) : Math.max(0, (data?.pages.at(-1)?.count ?? 0) - hidden.size);
  const empty = rows?.length === 0 && !hasNextPage;
  const withFilters = !!rows && !empty && (filtering || Math.max(count, rows.length) >= FILTER_FROM);

  const openSection = (section: Section) => {
    flushSync(() => setOpened([...opened, section]));
    // The button is gone: the focus goes on with the first quiz it brought.
    body.current?.querySelector<HTMLElement>(`[data-section="${section}"] li:nth-child(${SHOWN + 1}) a`)?.focus({ preventScroll: true });
  };
  // Its row goes: the focus moves to the row that takes its place, and the page stays where it is.
  const focusNextTo = (quizId: string) => {
    const links = () => [...document.querySelectorAll<HTMLElement>('[data-quiz-link]')];
    const place = links().findIndex((link) => link.dataset.quizLink === quizId);
    requestAnimationFrame(() => (links()[place] ?? links().at(-1) ?? newButton.current)?.focus({ preventScroll: true }));
  };
  const newQuiz = (label: string) => (
    <Button ref={newButton} icon="add" className="min-h-11" loading={opening} onPointerEnter={preloadForms} onClick={openForm}>
      {label}
    </Button>
  );
  const row = (item: QuizRow) => <QuizListRow key={item.quizId} row={item} lecture={names.lectures.get(item.lectureId ?? '')} courseName={names.courses?.get(item.courseId ?? '')} onDelete={setDeleting} />;

  let content;
  if (empty) {
    content = (
      <div key="empty" className={cn(CARD_CLASS, 'flex flex-col items-center gap-4 p-8 text-center sm:p-12', enter)}>
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="quiz" size={28} />
        </span>
        <h2 className="max-w-md text-balance font-headline text-headline-md text-on-surface">{t('quiz.page.empty')}</h2>
        <div className="mt-2">{newQuiz(t('quiz.page.first'))}</div>
      </div>
    );
  } else if (sections) {
    content = (
      <div key="list" ref={body} className={cn('flex flex-col gap-6', enter)}>
        {inSight(sections, opened, drawAll ? Infinity : FIRST_DRAWN).map(({ section, shown, total }) => {
          const short = total > SHOWN && !opened.includes(section);
          return (
            <section key={section} data-section={section} data-glide="" aria-labelledby={`quizzes-${section}`} className={CARD_CLASS}>
              <h2 id={`quizzes-${section}`} className="border-b border-outline-variant px-4 py-3.5 font-headline text-headline-sm text-on-surface sm:px-6">
                {t(`quiz.page.sections.${section}`)}
              </h2>
              <ul className="divide-y divide-outline-variant">{shown.map(row)}</ul>
              {short && (
                <button type="button" onClick={() => openSection(section)} className="min-h-11 w-full rounded-b-md border-t border-outline-variant px-6 text-label-lg text-primary -outline-offset-2 hover:bg-surface-container-low">
                  {/* The number only once it is certain. */}
                  {hasNextPage ? t('quiz.page.all') : t('quizzesOf.all', { count: total })}
                </button>
              )}
            </section>
          );
        })}
        {!found.length &&
          (looking || !filtering ? (
            <p role="status" className="py-12 text-center text-body-lg text-on-surface-variant">
              {t('quiz.filter.looking')}
            </p>
          ) : (
            <div className={cn(CARD_CLASS, 'flex flex-col items-center gap-4 p-8 text-center')}>
              <p className="text-body-lg text-on-surface">{t('quiz.filter.nothing')}</p>
              <Button
                variant="secondary"
                className="min-h-11"
                onClick={() => {
                  filterBy('', '');
                  searchField.current?.focus({ preventScroll: true });
                }}
              >
                {t('quiz.filter.clear')}
              </Button>
            </div>
          ))}
        {(isFetchNextPageError || tooMany) && (
          <div className="flex flex-col items-center gap-2 text-center">
            <p role={isFetchNextPageError ? 'alert' : undefined} className={cn('text-body-md', isFetchNextPageError ? 'text-error' : 'text-on-surface-variant')}>
              {isFetchNextPageError ? t('quiz.page.moreError') : t('quiz.page.limit', { count: rows?.length ?? 0 })}
            </p>
            <Button variant="ghost" className="min-h-11" loading={quizzes.isFetchingNextPage} onClick={() => void fetchNextPage()}>
              {t(isFetchNextPageError ? 'common.retry' : 'quiz.page.older')}
            </Button>
          </div>
        )}
      </div>
    );
  } else if (quizzes.isError && !data) {
    content = (
      <Banner
        tone="error"
        action={
          <Button variant="secondary" size="sm" icon="refresh" loading={quizzes.isFetching} onClick={() => void quizzes.refetch()}>
            {t('common.retry')}
          </Button>
        }
      >
        <p className="font-medium">{t('quiz.page.loadError')}</p>
        <p>{errorText(describeError(quizzes.error))}</p>
      </Banner>
    );
  } else {
    content = (
      <div aria-busy="true" className={cn(CARD_CLASS, 'divide-y divide-outline-variant')}>
        <span className="sr-only" role="status">
          {t('quiz.page.loading')}
        </span>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-4 sm:px-6">
            <div className="flex flex-1 flex-col gap-2.5 py-1">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-1/4" />
            </div>
            <Skeleton className="h-9 w-20" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={QUIZ_PAGE_CLASS}>
      {!empty && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-body-lg text-on-surface-variant" aria-live="polite">
            {rows && !looking ? t('quiz.page.count', { count }) : null}
          </p>
          {newQuiz(t('quiz.create.title'))}
        </div>
      )}
      {withFilters && <QuizFilters input={searchField} search={typed} onSearch={(text) => filterBy(text, course)} choices={choices.length > 1 || course ? choices : []} course={course} onCourse={(id) => filterBy(typed, id)} />}
      {content}
      {form && <form.Dialog start={form.start} onClose={() => setForm(null)} />}
      {deleting && <DeleteQuizDialog quiz={{ quizId: deleting.quizId, name: deleting.title }} onClose={() => setDeleting(null)} onStarted={() => focusNextTo(deleting.quizId)} />}
    </div>
  );
}
