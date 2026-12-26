import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { buttonClass } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';

/** The same width as the course pages. */
export const QUIZ_PAGE_CLASS = 'mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6';
export const CARD_CLASS = 'rounded-md border border-outline-variant bg-surface';

export interface QuizOrigin {
  lecture_id: string | null;
  course_id: string | null;
}

/** Passed on from page to page: opened from the list of all quizzes, the way back leads there. */
export interface FromState {
  from?: 'quizzes';
  /** What was searched for there, and the course. */
  search?: string;
}
export function useFrom(): FromState {
  const state = useLocation().state as FromState | null;
  return state?.from ? { from: 'quizzes', search: state.search } : {};
}

/** Where to make another quiz like this one. */
export const formPathOf = ({ lecture_id, course_id }: QuizOrigin) => (course_id ? `/courses/${course_id}${lecture_id ? `/lectures/${lecture_id}` : ''}` : '/quizzes');

/** The way back: to the list of quizzes, or to the lecture or course the quiz is about. */
export function useOrigin(origin: QuizOrigin | undefined): { to: string; label: string } {
  const { t } = useTranslation();
  const { from, search = '' } = useFrom();
  if (from) return { to: `/quizzes${search}`, label: t('quiz.backToQuizzes') };
  if (origin?.course_id && origin.lecture_id) return { to: `/courses/${origin.course_id}/lectures/${origin.lecture_id}`, label: t('quiz.backToLecture') };
  if (origin?.course_id) return { to: `/courses/${origin.course_id}`, label: t('quiz.backToCourse') };
  return { to: '/quizzes', label: t('quiz.backToQuizzes') };
}

export function OriginLink({ origin }: { origin: QuizOrigin | undefined }) {
  const { to, label } = useOrigin(origin);
  return (
    <Link to={to} className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3 self-start' })}>
      <Icon name="arrowBack" size={18} />
      {label}
    </Link>
  );
}

/** A page with one message: not found, being prepared, failed. */
export function QuizNotice({ icon, title, body, origin }: { icon: IconName; title: string; body: string; origin?: QuizOrigin }) {
  const { to, label } = useOrigin(origin);
  return (
    <div className={QUIZ_PAGE_CLASS}>
      <div className={`${CARD_CLASS} content-enter flex flex-col items-center gap-4 p-8 text-center sm:p-12`}>
        <span className="flex size-14 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <Icon name={icon} size={28} />
        </span>
        <h2 className="font-headline text-headline-md text-on-surface">{title}</h2>
        <p className="max-w-md text-body-lg text-on-surface-variant">{body}</p>
        <Link to={to} className={buttonClass({ variant: 'secondary', className: 'mt-2' })}>
          {label}
        </Link>
      </div>
    </div>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className="font-headline text-headline-sm text-on-surface">{children}</h3>;
}
