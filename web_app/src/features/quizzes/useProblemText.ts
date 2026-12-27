import { useTranslation } from 'react-i18next';
import type { QuizChoices } from './api';
import type { CreateProblem } from './create';
import { MAX_FILE_MB, typeNames } from './fileTypes';

/** Why there is no quiz, in the student's words. `kind`: what it was to be made from. */
export function useProblemText() {
  const { t, i18n } = useTranslation();
  return (problem: Exclude<CreateProblem, 'cancelled'>, kind: QuizChoices['kind']): string => {
    if (kind === 'exam' && problem === 'noText') return t('quiz.problems.noTextExam');
    if (problem === 'oldWord' || problem === 'oldSlides') return t(`errors.${problem}`);
    return t(`quiz.problems.${problem}`, { types: typeNames(i18n.language), max: MAX_FILE_MB });
  };
}
