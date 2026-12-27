import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { cn } from '../../shared/lib/cn';
import { useKept } from '../../shared/lib/kept';
import { dirOf } from '../../shared/lib/textDirection';
import { Banner } from '../../shared/ui/Banner';
import { Button, buttonClass } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Icon, type IconName } from '../../shared/ui/Icon';
import { Skeleton } from '../../shared/ui/Skeleton';
import { listCourseLectures } from './api';
import { CreateQuizForm, type QuizFormStart, type QuizLecture } from './CreateQuizForm';
import { lectureReason, MAX_FILE_MB, typeNames } from './fileTypes';
import { useCourseNames } from './queries';

type Source = 'lecture' | 'exam' | 'file';
const SOURCES: Array<{ source: Source; icon: IconName }> = [
  { source: 'lecture', icon: 'menuBook' },
  { source: 'exam', icon: 'libraryBooks' },
  { source: 'file', icon: 'upload' },
];

/**
 * "New quiz" on the quizzes page: first what it is made from, then the course and the lecture, then the
 * same form as on their pages. One dialog, whose steps have the same height. For a topic (from the progress page)
 * the course is known: only the lecture is asked for, and only when it is not certain. When the topic is from several,
 * the first is chosen and the form has a button to change it.
 */
export function NewQuizDialog({ start, onClose }: { start: QuizFormStart; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  // Sent here to choose another file.
  const sent = start.initial?.kind === 'file';
  const about = start.topic;
  const kept = about ? `new:${about.courseId}:${about.topic}:` : 'new:';
  const [source, setSource] = useKept<Source | null>(`${kept}source`, about ? 'lecture' : sent ? 'file' : null, sent);
  const [courseId, setCourseId] = useKept<string | null>(`${kept}course`, about?.courseId ?? null, sent);
  const [chosen, setLecture] = useKept<QuizLecture | null>(`${kept}lecture`, null, sent);
  /** Another lecture is being chosen for the topic. */
  const [changing, setChanging] = useState(false);
  const courses = useCourseNames(true);
  const only = courses.data?.length === 1 ? courses.data[0].course_id : null;
  const chosenCourse = source === 'file' ? null : (courseId ?? only);
  const lectures = useQuery({
    queryKey: queryKeys.courses.lectures(chosenCourse ?? ''),
    queryFn: ({ signal }) => listCourseLectures(chosenCourse!, signal),
    enabled: !!source && !!chosenCourse,
    select: (data) => ({
      name: data.course.course_name,
      // Oldest first, like the course page.
      lectures: data.lectures.map((item): QuizLecture => ({ id: item.lecture_id, name: item.lecture_name, reason: lectureReason(item) })),
    }),
  });
  const lecture = chosen ?? lectures.data?.lectures.find((item) => item.id === about?.lectureId) ?? null;
  const usable = lectures.data?.lectures.filter((item) => !item.reason).length ?? 0;
  const step = !source ? 'source' : source === 'file' ? 'form' : !chosenCourse ? 'course' : source === 'exam' && lectures.data && usable > 1 ? 'form' : lecture && !changing ? 'form' : 'lecture';

  // The pressed button is gone: the focus goes on in the next step.
  const body = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    (body.current?.querySelector<HTMLElement>('[data-first]') ?? body.current?.querySelector<HTMLElement>('input:not(:disabled)') ?? body.current)?.focus();
  }, [step]);

  const back = () => {
    if (changing) setChanging(false);
    else if (chosen) setLecture(null);
    else if (courseId) setCourseId(null);
    else setSource(null);
  };
  const backButton = (about ? changing || (chosen && !about.lectureId) : step !== 'source') && (
    <Button variant="ghost" size="sm" className="-ms-3 -mt-2 self-start" onClick={back}>
      <Icon name="arrowBack" size={18} />
      {t('quiz.new.back')}
    </Button>
  );
  const title = step === 'source' ? 'quiz.create.title' : step === 'course' ? 'quiz.new.course' : step === 'lecture' && source === 'lecture' && !about ? 'quiz.new.lecture' : source === 'exam' ? 'quiz.create.examTitle' : source === 'file' ? 'quiz.new.fileTitle' : 'quiz.create.title';

  let content: ReactNode;
  if (step === 'source') {
    content = (
      <ul className="flex flex-1 flex-col gap-3">
        {SOURCES.map(({ source: value, icon }) => (
          <li key={value} className="flex max-h-32 flex-1">
            <button
              type="button"
              data-first={value === 'lecture' || undefined}
              data-autofocus={value === 'lecture' || undefined}
              onClick={() => setSource(value)}
              className="flex min-h-20 w-full items-center gap-4 rounded-md border border-outline-variant p-4 text-start transition-colors duration-(--motion-state) hover:border-primary hover:bg-surface-container-low"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-container text-on-primary-container">
                <Icon name={icon} size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body-lg font-medium text-on-surface">{t(`quiz.new.${value}Source`)}</span>
                <span className="block text-body-sm text-on-surface-variant">{t(`quiz.new.${value}Hint`, { types: typeNames('file', i18n.language), max: MAX_FILE_MB })}</span>
              </span>
              <Icon name="chevronRight" size={20} className="shrink-0 text-on-surface-variant" />
            </button>
          </li>
        ))}
      </ul>
    );
  } else if (step === 'course') {
    content = (
      <Loaded query={courses}>
        {(all) =>
          all.length ? (
            <Choices
              items={all.map((course) => ({
                id: course.course_id,
                name: course.course_name,
                note: t('courses.lectureCount', { count: course.lecture_count }),
                off: source === 'exam' ? course.lecture_count < 2 : !course.lecture_count,
              }))}
              onChoose={setCourseId}
            />
          ) : (
            <Nothing text={t('quiz.new.noCourses')} to="/courses" label={t('quiz.new.toCourses')} />
          )
        }
      </Loaded>
    );
  } else if (step === 'lecture') {
    content = (
      <Loaded query={lectures}>
        {({ lectures: all }) =>
          source === 'exam' || !usable ? (
            <Nothing
              text={t(!all.length ? 'quiz.new.noLectures' : source === 'exam' ? 'quiz.new.fewLectures' : 'quiz.new.noUsable', { types: typeNames('lecture', i18n.language) })}
              to={`/courses/${chosenCourse}`}
              label={t('quiz.new.toCourse')}
            />
          ) : (
            <Choices
              items={(about ? about.among.flatMap((id) => all.find((item) => item.id === id) ?? []) : all).map((item) => ({ ...item, note: item.reason && t(`quiz.create.reasons.${item.reason}`, { types: typeNames('lecture', i18n.language) }), off: !!item.reason }))}
              current={changing ? lecture?.id : undefined}
              onChoose={(id) => {
                setLecture(all.find((item) => item.id === id)!);
                setChanging(false);
              }}
            />
          )
        }
      </Loaded>
    );
  } else {
    content = (
      <CreateQuizForm
        {...(about || (source === 'file' && start.initial?.kind === 'file') ? start : {})}
        target={source === 'file' ? { kind: 'file' } : source === 'exam' ? { kind: 'exam', courseId: chosenCourse!, courseName: lectures.data!.name, lectures: lectures.data!.lectures } : { kind: 'lecture', courseId: chosenCourse!, lecture: lecture! }}
        back={backButton}
        onOtherLecture={about?.lectureId && about.among.length > 1 ? () => setChanging(true) : undefined}
        onClose={onClose}
      />
    );
  }

  return (
    <Dialog title={t(title)} onClose={onClose} wide>
      <div ref={body} tabIndex={-1} className="flex min-h-[calc(85dvh-7.5rem)] flex-col outline-none sm:min-h-[min(29.7rem,100dvh-9.5rem)]">
        <div key={step} className="content-enter flex flex-1 flex-col gap-4">
          {step !== 'form' && backButton}
          {about && step === 'lecture' && <p className="-mt-1 text-body-lg text-on-surface">{t('quiz.new.topicFrom')}</p>}
          {content}
        </div>
      </div>
    </Dialog>
  );
}

/** While it loads, and when it could not. */
function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  const { t } = useTranslation();
  if (query.data !== undefined) return children(query.data);
  if (query.isError)
    return (
      <Banner
        tone="error"
        action={
          <Button variant="secondary" size="sm" icon="refresh" loading={query.isFetching} onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        }
      >
        {t('quiz.new.loadError')}
      </Banner>
    );
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span role="status" className="sr-only">
        {t('quiz.new.loading')}
      </span>
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </div>
  );
}

function Nothing({ text, to, label }: { text: string; to: string; label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
      <p className="max-w-sm text-body-lg text-on-surface-variant">{text}</p>
      <Link to={to} className={buttonClass({ variant: 'secondary' })}>
        {label}
      </Link>
    </div>
  );
}

interface Choice {
  id: string;
  name: string;
  note?: string;
  off: boolean;
}

/** One of a list. What can't be chosen stays, with the reason under it. `current`: the one that is chosen now. */
function Choices({ items, current, onChoose }: { items: Choice[]; current?: string; onChoose: (id: string) => void }) {
  const first = current ?? items.find((item) => !item.off)?.id;
  return (
    <ul className="divide-y divide-outline-variant overflow-y-auto rounded-md border border-outline-variant sm:max-h-[22rem]">
      {items.map(({ id, name, note, off }) => (
        <li key={id}>
          <button
            type="button"
            data-first={id === first || undefined}
            disabled={off}
            aria-current={id === current || undefined}
            onClick={() => onChoose(id)}
            className={cn('flex min-h-14 w-full items-center gap-3 px-4 py-2 text-start -outline-offset-2 transition-colors duration-(--motion-state)', off ? 'cursor-not-allowed' : 'hover:bg-surface-container-low')}
          >
            <span className="min-w-0 flex-1">
              <bdi dir={dirOf(name)} className={cn('block text-body-lg [overflow-wrap:anywhere] text-align-match-parent', off ? 'text-on-surface-variant' : 'text-on-surface')}>
                {name}
              </bdi>
              {note && <span className="block text-body-sm text-on-surface-variant">{note}</span>}
            </span>
            {!off && <Icon name={id === current ? 'check' : 'chevronRight'} size={20} className={cn('shrink-0', id === current ? 'text-primary' : 'text-on-surface-variant')} />}
          </button>
        </li>
      ))}
    </ul>
  );
}
