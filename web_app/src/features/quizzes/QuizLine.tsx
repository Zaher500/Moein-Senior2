import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import type { QuizRow } from './quizLists';

interface QuizLineProps {
  row: QuizRow;
  name: string;
  /** The same edges as the card around it. */
  inset: string;
  /** It can be the last thing in its card. */
  last: boolean;
  /** Its menu. */
  children?: ReactNode;
}

/** A quiz in one line, on the home, lecture and course pages (its texts are in the main file). The whole row opens it. */
export function QuizLine({ row, name, inset, last, children }: QuizLineProps) {
  const { t, i18n } = useTranslation();
  const { state } = row;
  const text =
    state.kind === 'open'
      ? t('quizzesOf.progress', { answered: state.answered, total: state.total })
      : state.kind === 'done'
        ? t('quizzesOf.done', { percentage: Math.round(state.percentage) })
        : t(`quizzesOf.${state.kind}`);
  return (
    <li
      data-glide={row.quizId}
      className={cn('group relative flex items-center bg-surface transition-colors duration-(--motion-state) hover:bg-surface-container-low has-[a:active]:bg-surface-container', last && 'last:rounded-b-md')}
    >
      <Link
        data-quiz-link={row.quizId}
        to={state.kind === 'done' ? `/quizzes/${row.quizId}/results/${state.attemptId}` : `/quizzes/${row.quizId}`}
        className={cn('flex min-h-14 min-w-0 flex-1 items-center py-3 focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus', last && 'group-last:after:rounded-b-md', inset, !!children && 'pe-0 sm:pe-0')}
      >
        <span className="min-w-0 flex-1">
          <bdi dir={dirOf(name)} className="block text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary text-align-match-parent">
            {name}
          </bdi>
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
          <span className="block text-body-sm text-on-surface-variant">
            {[row.questions && t('quizzesOf.questions', { count: row.questions }), row.createdAt && formatLongDate(row.createdAt, i18n.language)].filter(Boolean).join(' · ')}
          </span>
        </span>
      </Link>
      {children}
    </li>
  );
}
