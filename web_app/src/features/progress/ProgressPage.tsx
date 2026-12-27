import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';
import type { QuizFormStart, TopicStart } from '../quizzes/CreateQuizForm';
import type { ProgressData, TopicStats } from './api';
import { lectureRows, MAX_POINTS, pointsOf, sourceOf, startOf, weakTopics, wrongOf } from './progress';
import { failedOnce, useAnyQuiz, useLectureNames, useProgress, useReviewTopics, useTopicCourses } from './queries';
import { ScoreLine } from './ScoreLine';

type Forms = typeof import('../quizzes/forms');
// With the quiz pages: their texts, and the quiz opens right after it was created.
const loadForms = async () => (await import('../quizzes/quizzesChunk')).loadForms();
const preloadForms = () => void loadForms().catch(() => {});

const CARD = 'rounded-md border border-outline-variant bg-surface';
/** More than these are behind a button. */
const SHOWN = 5;

/** /progress: what the finished quizzes say. The h1 is in the shell header. */
export function ProgressPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const progress = useProgress();
  const topics = useReviewTopics();
  const { data } = progress;
  const none = data?.overview.total_attempts === 0;
  const names = useLectureNames([...new Set([...(data?.lecture_performance ?? []).map((lecture) => lecture.lecture_id), ...weakTopics(topics.data ?? []).flatMap((topic) => (topic.scope_type === 'lecture' ? topic.scope_id : []))])].sort());
  const courses = useTopicCourses(topics.data, names.names);
  const anyQuiz = useAnyQuiz(none);

  const [form, setForm] = useState<{ start: QuizFormStart; Dialog: Forms['NewQuizDialog'] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (key: string, start: QuizFormStart) => {
    setOpening(key);
    try {
      setForm({ start, Dialog: (await loadForms()).NewQuizDialog });
    } catch {
      toast.show({ tone: 'error', message: t('myProgress.topics.openFailed') });
    }
    setOpening(null);
  };

  const ready = none ? anyQuiz.data !== undefined || failedOnce(anyQuiz) : !!data;
  const enter = useContentEnter(ready);
  const failed = failedOnce(progress);
  // What is under the numbers appears at once, when each part has its answer or failed once: none pushes another down.
  const allThere = !none && (!!data || failed) && names.settled && (topics.data ? courses.settled : failedOnce(topics));
  // And stays: a part that is tried again does not take the others away.
  const [shown, setShown] = useState(false);
  if (allThere && !shown) setShown(true);
  const rest = !none && (shown || allThere);
  const enterRest = useContentEnter(rest);
  const known = { progress: data, names: names.names, courses: courses.lectures };
  let content: ReactNode;
  if (none && ready) {
    content = (
      <div className={cn(CARD, 'flex flex-col items-center gap-4 p-8 text-center sm:p-12', enter)}>
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name="monitoring" size={28} />
        </span>
        <h2 className="max-w-md text-balance font-headline text-headline-md text-on-surface">{t('myProgress.empty')}</h2>
        {anyQuiz.data === false ? (
          <Button className="mt-2 min-h-11" loading={!!opening} onPointerEnter={preloadForms} onClick={() => void open('first', {})}>
            {t('myProgress.first')}
          </Button>
        ) : (
          <Link to="/quizzes" className={buttonClass({ className: 'mt-2 min-h-11' })}>
            {t('myProgress.open')}
          </Link>
        )}
      </div>
    );
  } else {
    content = (
      <>
        {data && ready ? (
          <Numbers data={data} enter={enter} />
        ) : !data && failed ? (
          <Retry text={t('myProgress.loadError')} busy={progress.isFetching} onRetry={() => void progress.refetch()} />
        ) : (
          <div aria-busy="true" className={cn(CARD, 'flex flex-col gap-4 p-4 sm:p-6')}>
            <span role="status" className="sr-only">
              {t('myProgress.loading')}
            </span>
            {/* As high as the numbers. */}
            <div className="grid grid-cols-3 gap-4 sm:gap-6">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col items-center gap-2 sm:items-start">
                  <Skeleton className="h-7 w-16 sm:h-8" />
                  <Skeleton className="h-6 w-full max-w-28 max-[22.5rem]:h-10" />
                  <Skeleton className="h-3.5 w-12 sm:h-4" />
                </div>
              ))}
            </div>
            <div className="border-t border-outline-variant pt-3">
              <Skeleton className="h-5 w-2/3" />
            </div>
          </div>
        )}
        {rest ? (
          <div className={cn('flex flex-col gap-4 sm:gap-6', enterRest)}>
        <Card id="topics" title={t('myProgress.topics.title')}>
          {topics.data && !courses.settled && failedOnce(topics) ? (
            // Tried again, and its courses are on their way: the buttons must not come after the rows.
            <Rows label={t('myProgress.topics.loading')} />
          ) : topics.data ? (
            <Topics
              topics={topics.data}
              place={(topic) => {
                if (topic.scope_type === 'quiz') return t('myProgress.topics.fromFile', { name: data?.score_trend.find((point) => point.quiz_id === topic.scope_id)?.title ?? '…' });
                const lecture = names.names.get(topic.scope_id);
                if (topic.scope_type === 'lecture') return lecture ? `${lecture.lecture_name} · ${lecture.course_name}` : names.failed ? '' : t('myProgress.lectures.deleted');
                const source = sourceOf(topic, known);
                const course = courses.names && (courses.names.get(topic.scope_id) ?? t('myProgress.deletedCourse'));
                return [source?.certain && source.ids.length === 1 && courses.lectures.get(source.courseId)?.find(({ id }) => id === source.ids[0])?.name, course].filter(Boolean).join(' · ');
              }}
              startFor={(topic) => startOf(topic, known)}
              opening={opening}
              onTest={(key, topic) => void open(key, { topic })}
            />
          ) : (
            <Retry text={t('myProgress.topics.loadError')} busy={topics.isFetching} onRetry={() => void topics.refetch()} />
          )}
        </Card>
        {data && (
          <Card id="scores" title={t('myProgress.scores.title')} note={data.score_trend.length > MAX_POINTS ? t('myProgress.scores.last', { total: MAX_POINTS }) : undefined}>
            {data.score_trend.length > 1 ? (
              <ScoreLine points={pointsOf(data)} />
            ) : (
              <p className="text-body-lg text-on-surface [overflow-wrap:anywhere]">{t('myProgress.scores.one', { percentage: Math.round(data.overview.latest_score), title: data.score_trend[0]?.title })}</p>
            )}
          </Card>
        )}
        {data && data.lecture_performance.length > 0 && (
          <Card id="lectures" title={t('myProgress.lectures.title')}>
            {names.failed ? (
              <Retry text={t('myProgress.lectures.namesError')} busy={names.isFetching} onRetry={names.retry} />
            ) : (
              <Lectures data={data} names={names.names} />
            )}
          </Card>
        )}
          </div>
        ) : (
          <div aria-busy="true" className={cn(CARD, 'flex min-h-[80dvh] flex-col gap-4 p-4 sm:p-6')}>
            <Skeleton className="h-7 w-40" />
            <Rows label={t('myProgress.topics.loading')} />
          </div>
        )}
      </>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6">
      {content}
      {form && <form.Dialog key={form.start.topic?.topic} start={form.start} onClose={() => setForm(null)} />}
    </div>
  );
}

function Card({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`progress-${id}`} className={cn(CARD, 'flex flex-col gap-4 p-4 sm:p-6')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={`progress-${id}`} className="font-headline text-headline-sm text-on-surface">
          {title}
        </h2>
        {note && <p className="text-body-md text-on-surface-variant">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Retry({ text, busy, onRetry }: { text: string; busy: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Banner
      tone="error"
      action={
        <Button variant="secondary" size="sm" icon="refresh" loading={busy} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      }
    >
      {text}
    </Banner>
  );
}

function Rows({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <span role="status" className="sr-only">
        {label}
      </span>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

function Numbers({ data: { overview, difficulty_progression }, enter }: { data: ProgressData; enter: string | undefined }) {
  const { t } = useTranslation();
  const numbers = [
    { name: t('myProgress.numbers.correct'), value: `${Math.round(overview.accuracy)}%`, more: t('myProgress.numbers.correctOf', { correct: overview.correct_answers, total: overview.total_questions }) },
    { name: t('myProgress.numbers.finished'), value: String(overview.unique_quizzes_completed), more: t('myProgress.numbers.attempts', { count: overview.total_attempts }) },
    { name: t('myProgress.numbers.best'), value: `${Math.round(overview.best_score)}%`, more: t('myProgress.numbers.latest', { percentage: Math.round(overview.latest_score) }) },
  ];
  const level = difficulty_progression.at(-1)?.difficulty;
  return (
    <section aria-label={t('myProgress.numbers.title')} className={cn(CARD, 'flex flex-col gap-4 p-4 sm:p-6', enter)}>
      <dl className="grid grid-cols-3 divide-x divide-outline-variant">
        {numbers.map(({ name, value, more }) => (
          <div key={name} className="flex flex-col px-1 text-center sm:px-6 sm:text-start sm:first:ps-0 sm:last:pe-0">
            <dt className="text-body-md text-balance text-on-surface sm:text-body-lg">{name}</dt>
            <dd dir="ltr" className="order-first font-headline text-headline-md min-[22.5rem]:text-headline-lg text-primary rtl:sm:text-end">
              {value}
            </dd>
            <dd className="mt-auto text-body-sm text-on-surface-variant sm:text-body-md">{more}</dd>
          </div>
        ))}
      </dl>
      {level !== undefined && <p className="border-t border-outline-variant pt-3 text-body-sm text-pretty text-on-surface-variant">{t('myProgress.difficulty', { level })}</p>}
    </section>
  );
}

interface TopicsProps {
  topics: TopicStats[];
  /** Where the topic is from. */
  place: (topic: TopicStats) => string;
  startFor: (topic: TopicStats) => TopicStart | null;
  opening: string | null;
  onTest: (key: string, start: TopicStart) => void;
}

function Topics({ topics, place, startFor, opening, onTest }: TopicsProps) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const weak = weakTopics(topics);
  if (!weak.length) return <p className="text-body-lg text-on-surface-variant">{t(topics.some((topic) => topic.priority !== 'INSUFFICIENT_DATA') ? 'myProgress.topics.none' : 'myProgress.topics.few')}</p>;
  return (
    <>
      <ul className="-my-1 divide-y divide-outline-variant">
        {weak.slice(0, all ? undefined : SHOWN).map((item) => {
          const key = `${item.scope_id}:${item.topic}`;
          const start = startFor(item);
          return (
            <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-48">
                <p dir={dirOf(item.topic)} className="text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] text-align-match-parent">
                  {item.topic}
                </p>
                <p className="text-body-sm text-on-surface-variant [overflow-wrap:anywhere]">{place(item)}</p>
              </div>
              <p className="text-body-md text-on-surface">{t('myProgress.topics.wrong', { wrong: wrongOf(item), total: item.evaluated_questions })}</p>
              {start && (
                <Button variant="tonal" size="sm" className="ms-auto min-h-11" loading={opening === key} aria-label={t('myProgress.topics.testLabel', { topic: item.topic })} onPointerEnter={preloadForms} onClick={() => onTest(key, start)}>
                  {t('myProgress.topics.test')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <ShowAll total={weak.length} open={all} onOpen={() => setAll(true)} />
      <p className="text-body-sm text-on-surface-variant">{t('myProgress.topics.note')}</p>
    </>
  );
}

function ShowAll({ total, open, onOpen }: { total: number; open: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  if (open || total <= SHOWN) return null;
  return (
    <Button variant="ghost" className="-my-1 min-h-11 self-center" onClick={onOpen}>
      {t('myProgress.all', { total })}
    </Button>
  );
}

function Lectures({ data, names }: { data: ProgressData; names: Parameters<typeof lectureRows>[1] }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const rows = lectureRows(data.lecture_performance, names);
  const others = rows.reduce((sum, row) => sum + row.attempts, 0) < data.overview.total_attempts;
  return (
    <>
      <ul className="flex flex-col gap-4">
        {rows.slice(0, all ? undefined : SHOWN).map(({ id, name, attempts, average, deleted }) => {
          const title = name ?? t(deleted > 1 ? 'myProgress.lectures.deletedAll' : 'myProgress.lectures.deleted');
          const percentage = Math.round(average);
          return (
            <li key={id} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-4">
                <p dir={dirOf(title)} className={cn('min-w-0 flex-1 text-body-lg [overflow-wrap:anywhere] text-align-match-parent', name ? 'text-on-surface' : 'text-on-surface-variant')}>
                  {title}
                </p>
                <p className="shrink-0 text-body-lg text-on-surface">
                  <span className="sr-only">{t('myProgress.lectures.average', { percentage })}</span>
                  <span aria-hidden="true" dir="ltr">
                    {percentage}%
                  </span>
                </p>
              </div>
              <span aria-hidden="true" className="contents">
                <ProgressBar label="" value={average} className="h-1.5" />
              </span>
              <p className="text-body-sm text-on-surface-variant">{t('myProgress.numbers.attempts', { count: attempts })}</p>
            </li>
          );
        })}
      </ul>
      <ShowAll total={rows.length} open={all} onOpen={() => setAll(true)} />
      {others && <p className="text-body-sm text-on-surface-variant">{t('myProgress.lectures.others')}</p>}
    </>
  );
}
