import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import type { QuizQuestion } from './api';
import { answerState, type AnswerState } from './choices';

const LABEL = { answered: 'quiz.list.answered', dontKnow: 'quiz.list.dontKnow', open: 'quiz.list.unanswered' } as const;
const LOOK: Record<AnswerState, string> = {
  answered: 'border-primary bg-primary-container text-on-primary-container',
  dontKnow: 'border-dashed border-outline bg-surface-container text-on-surface',
  open: 'border-outline-variant bg-surface text-on-surface-variant',
};

/** What a square shows besides its colour: a check, a question mark, or nothing. */
function Mark({ state }: { state: AnswerState }) {
  const { t } = useTranslation();
  if (state === 'open') return null;
  return (
    <span aria-hidden="true" className="flex h-3 items-center text-label-md font-semibold">
      {state === 'answered' ? <Icon name="check" size={13} /> : t('quiz.list.mark')}
    </span>
  );
}

interface QuestionListProps {
  questions: QuizQuestion[];
  answers: Readonly<Record<string, string>>;
  index: number;
  onGo: (index: number) => void;
}

/** Every question with its state; the current one has a ring. */
export function QuestionList({ questions, answers, index, onGo }: QuestionListProps) {
  const { t } = useTranslation();
  const square = 'flex flex-col items-center justify-center rounded-md border';
  return (
    <div className="flex flex-col gap-4">
      <ol className="-m-1 grid max-h-[min(24rem,45dvh)] grid-cols-5 gap-2 overflow-y-auto p-1">
        {questions.map((question, i) => {
          const state = answerState(question, answers[question.question_id]);
          return (
            <li key={question.question_id}>
              <button
                type="button"
                aria-current={i === index ? 'step' : undefined}
                aria-label={t('quiz.list.item', { number: i + 1, state: t(LABEL[state]) })}
                onClick={() => onGo(i)}
                className={cn(
                  square,
                  'h-12 w-full text-label-lg transition-[background-color,border-color] duration-(--motion-state) ease-state hover:border-outline',
                  LOOK[state],
                  i === index && 'ring-2 ring-primary ring-offset-1 ring-offset-surface',
                )}
              >
                {i + 1}
                <Mark state={state} />
              </button>
            </li>
          );
        })}
      </ol>
      <ul aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-2 text-label-md wide:grid wide:grid-cols-2 text-on-surface-variant">
        {(['answered', 'dontKnow', 'open'] as const).map((state) => (
          <li key={state} className="flex items-center gap-1.5">
            <span className={cn(square, 'size-5 rounded-sm', LOOK[state])}>
              <Mark state={state} />
            </span>
            {t(LABEL[state])}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="mx-0.5 size-4 rounded-sm border border-outline-variant ring-2 ring-primary ring-offset-1 ring-offset-surface" />
          {t('quiz.list.current')}
        </li>
      </ul>
    </div>
  );
}
