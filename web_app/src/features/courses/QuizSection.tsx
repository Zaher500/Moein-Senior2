import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Menu } from '../../shared/ui/Menu';
import { useToast } from '../../shared/ui/Toast';
import type { QuizRow } from '../quizzes/quizLists';
import { loadQuizParts, type QuizParts } from './quizParts';

const SHOWN = 3;

interface QuizSectionProps {
  rows: QuizRow[];
  /** On a lecture page: a quiz is named by what it asks about, not by the lecture's name again. */
  lectureName?: string;
  className?: string;
}

/** The quizzes of a lecture, or those from several lectures of a course that are not finished. Each row opens its quiz. */
export function QuizSection({ rows, lectureName, className }: QuizSectionProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [all, setAll] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [deleting, setDeleting] = useState<{ quiz: { quizId: string; name: string }; Dialog: QuizParts['DeleteQuizDialog'] } | null>(null);
  const askDelete = async ({ quizId, title }: QuizRow) => {
    try {
      setDeleting({ quiz: { quizId, name: title }, Dialog: (await loadQuizParts()).DeleteQuizDialog });
    } catch {
      toast.show({ tone: 'error', message: t('lecture.quiz.openFailed') });
    }
  };
  const nameOf = (row: QuizRow) => {
    if (lectureName === undefined) return row.title;
    const suffix = ` - ${lectureName}`;
    if (row.source !== 'SCOPE') return t('quizzesOf.whole');
    return row.title.endsWith(suffix) ? row.title.slice(0, -suffix.length) : row.title;
  };
  const stateText = ({ state }: QuizRow) => {
    if (state.kind === 'open') return t('quizzesOf.progress', { answered: state.answered, total: state.total });
    if (state.kind === 'done') return t('quizzesOf.done', { percentage: Math.round(state.percentage) });
    return t(`quizzesOf.${state.kind}`);
  };
  // The same edges as the cards around it.
  const inset = lectureName === undefined ? 'px-4 sm:px-6' : 'px-6';
  const more = rows.length > SHOWN && !all;
  return (
    <section aria-labelledby="quizzes-title" data-glide="" className={cn('rounded-md border border-outline-variant bg-surface', className)}>
      <h3 id="quizzes-title" ref={heading} tabIndex={-1} className={cn('outline-none pt-5 pb-3 font-headline text-headline-sm text-on-surface', inset)}>
        {t(lectureName === undefined ? 'quizzesOf.courseTitle' : 'quizzesOf.title')}
      </h3>
      <ul className="divide-y divide-outline-variant border-t border-outline-variant">
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => {
          const { state } = row;
          const text = stateText(row);
          return (
            <li
              key={row.quizId}
              data-glide={row.quizId}
              className={cn('group relative flex items-center bg-surface transition-colors duration-(--motion-state) hover:bg-surface-container-low has-[a:active]:bg-surface-container', !more && 'last:rounded-b-md')}
            >
              <Link
                data-quiz-link={row.quizId}
                to={state.kind === 'done' ? `/quizzes/${row.quizId}/results/${state.attemptId}` : `/quizzes/${row.quizId}`}
                className={cn('flex min-h-14 min-w-0 flex-1 items-center py-3 focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus', !more && 'group-last:after:rounded-b-md', inset, 'pe-0 sm:pe-0')}
              >
                <span className="min-w-0 flex-1">
                  <bdi dir={dirOf(nameOf(row))} className="block text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary text-align-match-parent">
                    {nameOf(row)}
                  </bdi>
                  {text && (
                    <span className={cn('flex items-center gap-2 text-body-md', state.kind === 'failed' ? 'text-error' : state.kind === 'new' || state.kind === 'open' ? 'text-primary' : 'text-on-surface-variant')}>
                      {text}
                      {state.kind === 'preparing' && (
                        <span aria-hidden="true" className="waiting-dots inline-flex gap-1">
                          <i />
                          <i />
                          <i />
                        </span>
                      )}
                    </span>
                  )}
                  <span className="block text-body-sm text-on-surface-variant">
                    {[row.questions && t('quizzesOf.questions', { count: row.questions }), row.createdAt && formatLongDate(row.createdAt, i18n.language)].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </Link>
              <Menu label={t('common.optionsFor', { name: nameOf(row) })} className="z-1 mx-2 sm:mx-4" items={[{ label: t('common.delete'), icon: 'delete', danger: true, onSelect: () => void askDelete(row) }]} />
            </li>
          );
        })}
      </ul>
      {more && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-11 w-full rounded-b-md border-t border-outline-variant px-6 text-label-lg text-primary -outline-offset-2 hover:bg-surface-container-low"
        >
          {t('quizzesOf.all', { count: rows.length })}
        </button>
      )}
      {deleting && <deleting.Dialog quiz={deleting.quiz} onClose={() => setDeleting(null)} onStarted={() => requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))} />}
    </section>
  );
}
