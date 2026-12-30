import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { formatLongDate } from '../../i18n/formatDate';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { buttonClass } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import { ProgressBar } from '../../shared/ui/ProgressBar';
import type { LectureName } from './api';
import type { FromState } from './QuizFrame';
import type { QuizRow } from './quizLists';

interface QuizListRowProps {
  row: QuizRow;
  /** Both come after the row. */
  lecture?: LectureName;
  courseName?: string;
  /** The same function every time: a row is drawn again only when something in it changes. */
  onDelete: (row: QuizRow) => void;
}

const ACTIONS = { new: 'quiz.page.start', open: 'quiz.page.continue', done: 'quiz.page.result', preparing: 'quiz.watch.show', failed: 'quiz.page.why' } as const;

/**
 * One quiz: its name, where it is from, its state, and one action that follows from the state. The whole row opens
 * the quiz: the name's link is stretched over it, like on a course card. The button goes to the same place, so
 * screen readers and the Tab key get one link, which says both.
 */
export const QuizListRow = memo(function QuizListRow({ row, lecture, courseName, onDelete }: QuizListRowProps) {
  const { t, i18n } = useTranslation();
  const { quizId, title, state, source } = row;
  const url = state.kind === 'done' ? `/quizzes/${quizId}/results/${state.attemptId}` : `/quizzes/${quizId}`;
  const from: FromState = { from: 'quizzes', search: useLocation().search };
  const course = lecture?.course_name ?? courseName;
  // A name that the title says already is not said again.
  const origin = [source && t(`quiz.page.source.${source}`), lecture && !title.endsWith(lecture.lecture_name) && lecture.lecture_name, course !== title && course].filter((part) => typeof part === 'string');
  const facts = [row.questions && t('quiz.questions', { count: row.questions }), row.createdAt && formatLongDate(row.createdAt, i18n.language)].filter(Boolean).join(' · ');
  const action = t(ACTIONS[state.kind]);
  const progress = state.kind === 'open' ? t('quizzesOf.progress', { answered: state.answered, total: state.total }) : '';

  return (
    <li
      data-quiz-row={quizId}
      data-glide={quizId}
      className="group relative flex flex-wrap items-center gap-x-4 gap-y-3 bg-surface px-4 py-4 transition-colors duration-(--motion-state) last:rounded-b-md hover:bg-surface-container-low has-[[data-quiz-link]:active]:bg-surface-container sm:px-6"
    >
      <div className="min-w-0 basis-full md:basis-0 md:grow">
        <Link
          to={url}
          state={from}
          data-quiz-link={quizId}
          aria-label={t('quiz.page.actionLabel', { action, name: title })}
          dir={dirOf(title)}
          className="block w-fit max-w-full text-align-match-parent text-body-lg font-medium text-on-surface transition-colors duration-(--motion-state) [overflow-wrap:anywhere] group-hover:text-primary focus-visible:outline-none after:absolute after:inset-0 group-last:after:rounded-b-md focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
        >
          {title}
        </Link>
        <p className="mt-0.5 min-h-5 truncate text-body-sm text-on-surface-variant">
          {origin.map((part, index) => (
            <span key={index}>
              {index > 0 && ' · '}
              <bdi>{part}</bdi>
            </span>
          ))}
        </p>
        <p className="min-h-5 text-body-sm text-on-surface-variant">{facts}</p>
      </div>
      <div className="flex min-h-9 min-w-0 flex-1 items-center md:w-52 md:flex-none">
        {state.kind === 'open' ? (
          <div className="flex w-full max-w-52 flex-col gap-1.5">
            <span className="text-label-md text-primary">{progress}</span>
            <ProgressBar label={progress} value={(state.answered / state.total) * 100} height="h-1.5" />
          </div>
        ) : (
          <span className={cn('inline-flex items-center gap-1.5 text-label-md', state.kind === 'failed' ? 'text-error' : state.kind === 'new' ? 'text-primary' : 'text-on-surface-variant')}>
            {state.kind === 'failed' && <Icon name="error" size={16} />}
            {state.kind === 'done' ? t('quizzesOf.done', { percentage: Math.round(state.percentage) }) : t(`quizzesOf.${state.kind}`)}
            {state.kind === 'preparing' && (
              <span aria-hidden="true" className="waiting-dots inline-flex gap-1">
                <i />
                <i />
                <i />
              </span>
            )}
          </span>
        )}
      </div>
      <div className="ms-auto flex items-center gap-1">
        <Link to={url} state={from} aria-hidden="true" tabIndex={-1} className={buttonClass({ variant: 'tonal', size: 'sm', className: 'relative z-1 min-w-20' })}>
          {action}
        </Link>
        <Menu label={t('common.optionsFor', { name: title })} className="z-1 -me-2" items={[{ label: t('common.delete'), icon: 'delete', onSelect: () => onDelete(row), danger: true }]} />
      </div>
    </li>
  );
});
