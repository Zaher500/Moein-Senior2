import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { Icon } from '../../shared/ui/Icon';
import type { QuizRow } from '../quizzes/quizLists';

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
  const [all, setAll] = useState(false);
  const nameOf = (row: QuizRow) => {
    if (lectureName === undefined) return row.title;
    const suffix = ` - ${lectureName}`;
    if (!row.topic) return t('quizzesOf.whole');
    return row.title.endsWith(suffix) ? row.title.slice(0, -suffix.length) : row.title;
  };
  const stateText = ({ state }: QuizRow) => {
    if (state.kind === 'open') return t('quizzesOf.progress', { answered: state.answered, total: state.total });
    if (state.kind === 'done') return t('quizzesOf.done', { percentage: Math.round(state.percentage) });
    return state.kind === 'unknown' ? null : t(`quizzesOf.${state.kind}`);
  };
  // The same edges as the cards around it.
  const inset = lectureName === undefined ? 'px-4 sm:px-6' : 'px-6';
  return (
    <section aria-labelledby="quizzes-title" className={cn('overflow-hidden rounded-md border border-outline-variant bg-surface', className)}>
      <h3 id="quizzes-title" className={cn('pt-5 pb-3 font-headline text-headline-sm text-on-surface', inset)}>
        {t(lectureName === undefined ? 'quizzesOf.courseTitle' : 'quizzesOf.title')}
      </h3>
      <ul className="divide-y divide-outline-variant border-t border-outline-variant">
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => {
          const { state } = row;
          const text = stateText(row);
          return (
            <li key={row.quizId}>
              <Link
                to={state.kind === 'done' ? `/quizzes/${row.quizId}/results/${state.attemptId}` : `/quizzes/${row.quizId}`}
                className={cn('flex min-h-14 items-center gap-3 py-3 -outline-offset-2 transition-colors duration-(--motion-state) hover:bg-surface-container-low', inset)}
              >
                <span className="min-w-0 flex-1">
                  <bdi dir={dirOf(nameOf(row))} className="block text-body-lg font-medium text-on-surface [overflow-wrap:anywhere] text-align-match-parent">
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
                <Icon name="chevronRight" size={20} className="shrink-0 text-on-surface-variant" />
              </Link>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN && !all && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-11 w-full border-t border-outline-variant px-6 text-label-lg text-primary -outline-offset-2 hover:bg-surface-container-low"
        >
          {t('quizzesOf.all', { count: rows.length })}
        </button>
      )}
    </section>
  );
}
