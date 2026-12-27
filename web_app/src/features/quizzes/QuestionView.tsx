import { useId, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import type { QuizQuestion } from './api';
import { choicesOf, chosenValue, DONT_KNOW, offersDontKnow, TRUE } from './choices';
import { QuizText } from './QuizText';

interface QuestionViewProps {
  question: QuizQuestion;
  number: number;
  total: number;
  answer: string | undefined;
  onChoose: (answer: string) => void;
  headingRef: Ref<HTMLHeadingElement>;
}

/** One question and its choices, a native radio group. "I don't know" is in the group, apart and quieter. */
export function QuestionView({ question, number, total, answer, onChoose, headingRef }: QuestionViewProps) {
  const { t } = useTranslation();
  const id = useId();
  const trueFalse = question.question_type === 'TRUE_FALSE';
  const chosen = chosenValue(question, answer);
  const radio = (value: string) => ({ name: `${id}-choice`, checked: chosen === value, onChange: () => onChoose(value) });
  return (
    <>
      <p className="text-label-md text-on-surface-variant">{t(trueFalse ? 'quiz.types.trueFalse' : 'quiz.types.mcq')}</p>
      <h3 ref={headingRef} id={id} tabIndex={-1} className="mt-2 short:mt-1 rounded-sm text-[1.125rem] leading-8 font-semibold text-on-surface outline-offset-4 sm:text-[1.25rem] sm:leading-9 short:sm:leading-8">
        <span className="sr-only">{t('quiz.take.position', { number, total })}: </span>
        <QuizText>{question.question_text}</QuizText>
      </h3>
      <div role="radiogroup" aria-labelledby={id} className="mt-5 flex flex-col gap-3 short:mt-3 short:gap-2">
        <div className={trueFalse ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-3 short:gap-2'}>
          {choicesOf(question).map((choice) => (
            <label
              key={choice.value}
              className={cn(
                'quiz-choice focus-ring-within flex cursor-pointer rounded-md border px-4 py-3.5 text-on-surface short:py-2',
                trueFalse ? 'min-h-20 flex-col items-center justify-center gap-2 text-title-md' : 'min-h-14 short:min-h-11 items-start gap-3 text-body-lg',
                chosen === choice.value ? 'border-primary bg-primary-container' : 'border-outline-variant bg-surface hover:border-outline hover:bg-surface-container-low',
              )}
            >
              <input type="radio" className="peer sr-only" {...radio(choice.value)} />
              <Dot className={trueFalse ? undefined : 'mt-1'} />
              {trueFalse ? t(choice.value === TRUE ? 'quiz.answers.true' : 'quiz.answers.false') : <QuizText>{choice.text}</QuizText>}
            </label>
          ))}
        </div>
        {offersDontKnow(question) && (
          <label
            className={cn(
              'quiz-choice focus-ring-within mt-2 short:mt-0 flex min-h-11 w-fit cursor-pointer items-center gap-2.5 self-start rounded-md border border-dashed px-4 py-2 text-body-md',
              chosen === DONT_KNOW ? 'border-outline bg-surface-container text-on-surface' : 'border-transparent text-on-surface-variant hover:bg-surface-container-low',
            )}
          >
            <input type="radio" className="peer sr-only" {...radio(DONT_KNOW)} />
            <Dot quiet />
            {t('quiz.answers.dontKnow')}
          </label>
        )}
      </div>
    </>
  );
}

/** The drawn radio button beside the hidden real one. */
function Dot({ quiet, className }: { quiet?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'quiz-dot flex shrink-0 items-center justify-center rounded-full border-2 border-outline',
        quiet ? 'size-4 peer-checked:border-on-surface-variant' : 'size-5 peer-checked:border-primary',
        className,
      )}
    >
      <span className={cn('rounded-full', quiet ? 'size-1.5 bg-on-surface-variant' : 'size-2.5 bg-primary')} />
    </span>
  );
}
