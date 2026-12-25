import type { QuizQuestion } from './api';

/** "I don't know", as it is saved: one fixed text, whatever the page's language. Shown translated. */
export const DONT_KNOW = "I don't know";
export const TRUE = 'True';
export const FALSE = 'False';
/** The server's limit for an answer. A longer option is sent cut: the right answer is never longer (its column has the same limit), so grading stays correct. */
const MAX_ANSWER = 255;

export interface Choice {
  /** What is sent, and what tells two choices apart. */
  value: string;
  text: string;
}

const cut = (text: string) => [...text].slice(0, MAX_ANSWER).join('').trim();
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The choices of a question: blank options left out, exact repeats shown once. */
export function choicesOf(question: QuizQuestion): Choice[] {
  if (question.question_type === 'TRUE_FALSE') return [TRUE, FALSE].map((value) => ({ value, text: value }));
  const choices = new Map<string, Choice>();
  for (const option of question.options) {
    const text = option.trim();
    const value = cut(text);
    if (value && !choices.has(value)) choices.set(value, { value, text });
  }
  return [...choices.values()];
}

/** False when the question itself offers that text: then it is an option like the others. */
export const offersDontKnow = (question: QuizQuestion) => !choicesOf(question).some((choice) => same(choice.value, DONT_KNOW));

export const isDontKnow = (question: QuizQuestion, answer: string | undefined) => answer !== undefined && same(answer, DONT_KNOW) && offersDontKnow(question);

/** The value of the choice a saved answer stands for; undefined when nothing on screen matches it. */
export function chosenValue(question: QuizQuestion, answer: string | undefined): string | undefined {
  if (answer === undefined) return undefined;
  if (isDontKnow(question, answer)) return DONT_KNOW;
  const choices = choicesOf(question);
  return (choices.find((choice) => choice.value === answer) ?? choices.find((choice) => same(choice.value, answer)))?.value;
}

/** The whole text of a stored answer: the server and `value` have only its first 255 characters. */
export function fullText(question: QuizQuestion | undefined, answer: string): string {
  const value = question && chosenValue(question, answer);
  return (value && choicesOf(question).find((choice) => choice.value === value)?.text) || answer;
}

export type AnswerState = 'answered' | 'dontKnow' | 'open';

export function answerState(question: QuizQuestion, answer: string | undefined): AnswerState {
  const value = chosenValue(question, answer);
  if (value === undefined) return 'open';
  return isDontKnow(question, value) ? 'dontKnow' : 'answered';
}
