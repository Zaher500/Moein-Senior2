import { useId, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { dirOf } from '../../shared/lib/textDirection';
import { usePhone } from '../../shared/lib/usePhone';
import { Dialog } from '../../shared/ui/Dialog';
import { Icon } from '../../shared/ui/Icon';

export interface CourseChoice {
  id: string;
  name: string;
}

interface QuizFiltersProps {
  search: string;
  onSearch: (text: string) => void;
  input: Ref<HTMLInputElement>;
  /** Empty: there is nothing to choose between. */
  choices: CourseChoice[];
  /** '' for all. */
  course: string;
  onCourse: (id: string) => void;
}

const FIELD = 'min-h-11 w-full rounded-md border border-outline bg-surface text-body-md text-on-surface transition-colors duration-(--motion-state) focus:border-primary';

/** One row above the quizzes: a search by name, and one course. */
export function QuizFilters({ search, onSearch, input, choices, course, onCourse }: QuizFiltersProps) {
  const { t } = useTranslation();
  const id = useId();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const all = [{ id: '', name: t('quiz.filter.all') }, ...choices];
  const name = all.find((choice) => choice.id === course)?.name;
  const label = t('quiz.filter.course');
  const chosen = 'border-primary bg-primary-container text-on-primary-container';
  return (
    <search className="flex gap-2 sm:gap-3">
      <div className="relative flex min-w-0 flex-1 items-center">
        <Icon name="search" size={20} className="pointer-events-none absolute start-3 text-on-surface-variant" />
        <input
          ref={input}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          aria-label={t('quiz.filter.search')}
          placeholder={t('quiz.filter.placeholder')}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && search) onSearch('');
            if (event.key === 'Enter') event.currentTarget.blur(); // the phone's keyboard goes, the quizzes are there
          }}
          className={cn(FIELD, 'truncate ps-10 pe-3 placeholder:text-on-surface-variant', search && 'pe-11')}
        />
        {search && (
          <button
            type="button"
            onClick={(event) => {
              onSearch('');
              event.currentTarget.parentElement?.querySelector('input')?.focus();
            }}
            aria-label={t('quiz.filter.clearSearch')}
            className="absolute end-0 inline-flex size-11 items-center justify-center rounded-md text-on-surface-variant hover:text-on-surface"
          >
            <Icon name="close" size={18} />
          </button>
        )}
      </div>
      {choices.length > 0 && (
        <div className="relative flex w-[42%] max-w-72 shrink-0 items-center">
          {phone ? (
            <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`${label}: ${name}`} className={cn(FIELD, 'truncate ps-3 pe-9 text-start', course && chosen)}>
              <bdi>{name}</bdi>
            </button>
          ) : (
            <>
              <label htmlFor={id} className="sr-only">
                {label}
              </label>
              <select id={id} value={course} onChange={(event) => onCourse(event.target.value)} className={cn(FIELD, 'cursor-pointer appearance-none truncate ps-3 pe-9', course && chosen)}>
                {all.map((choice) => (
                  <option key={choice.id} value={choice.id} className="bg-surface text-on-surface">
                    {choice.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <Icon name="expandMore" size={20} className={cn('pointer-events-none absolute end-2.5', course ? 'text-on-primary-container' : 'text-on-surface-variant')} />
        </div>
      )}
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <ul className="-mx-3 -my-2">
            {all.map((choice) => (
              <li key={choice.id}>
                <button
                  type="button"
                  aria-pressed={choice.id === course}
                  data-autofocus={choice.id === course || undefined}
                  onClick={() => {
                    setOpen(false);
                    onCourse(choice.id);
                  }}
                  className={cn('flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-start text-body-lg', choice.id === course ? 'font-medium text-primary' : 'text-on-surface hover:bg-surface-container-low')}
                >
                  <bdi dir={dirOf(choice.name)} className="min-w-0 flex-1 [overflow-wrap:anywhere] text-align-match-parent">{choice.name}</bdi>
                  {choice.id === course && <Icon name="check" size={20} />}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </search>
  );
}
