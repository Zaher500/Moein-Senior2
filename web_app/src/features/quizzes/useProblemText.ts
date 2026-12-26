import { useTranslation } from 'react-i18next';
import type { CreateProblem } from './create';
import { MAX_FILE_MB, typeNames } from './fileTypes';

/** Why there is no quiz, in the student's words. `exam`: it was to be made from several lectures. */
export function useProblemText() {
  const { t, i18n } = useTranslation();
  return (problem: Exclude<CreateProblem, 'cancelled'>, exam: boolean): string => {
    if (exam && problem === 'noText') return t('quiz.problems.noTextExam');
    return t(`quiz.problems.${problem}`, { types: typeNames(i18n.language), max: MAX_FILE_MB });
  };
}
