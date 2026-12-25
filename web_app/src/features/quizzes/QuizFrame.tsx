import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { buttonClass } from '../../shared/ui/Button';
import { Icon, type IconName } from '../../shared/ui/Icon';

/** The same width as the course pages. */
export const QUIZ_PAGE_CLASS = 'mx-auto flex w-full max-w-[70rem] flex-col gap-4 sm:gap-6';
export const CARD_CLASS = 'rounded-md border border-outline-variant bg-surface';

export interface QuizOrigin {
  lecture_id: string | null;
  course_id: string | null;
}

/** Where a quiz comes from: its lecture, its course (an exam), or the courses. */
export function useOrigin(origin: QuizOrigin | undefined): { to: string; label: string } {
  const { t } = useTranslation();
  if (origin?.course_id && origin.lecture_id) return { to: `/courses/${origin.course_id}/lectures/${origin.lecture_id}`, label: t('quiz.backToLecture') };
  if (origin?.course_id) return { to: `/courses/${origin.course_id}`, label: t('quiz.backToCourse') };
  return { to: '/courses', label: t('quiz.backToCourses') };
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
