import { describe, expect, it } from 'vitest';
import { mixedQuiz, sampleQuiz } from '../../test/quizServer';
import { answerState, choicesOf, chosenValue, DONT_KNOW, isDontKnow, offersDontKnow } from './choices';
import type { QuizQuestion } from './api';

const mcq = (options: string[]): QuizQuestion => ({ question_id: 'q', question_type: 'MCQ', question_text: '?', options, order: 1 });

describe('choicesOf', () => {
  it('leaves out blank options and shows an exact repeat once; a different case stays', () => {
    expect(choicesOf(mcq(['A', ' ', 'A ', 'a', ''])).map((choice) => choice.text)).toEqual(['A', 'a']);
  });
  it('sends at most 255 characters of a long option, counted as the server counts, and shows all of it', () => {
    const long = `${'😀'.repeat(300)}`;
    const [choice] = choicesOf(mcq([long]));
    expect([...choice.value]).toHaveLength(255);
    expect(choice.text).toBe(long);
    expect(chosenValue(mcq([long]), choice.value)).toBe(choice.value);
  });
  it('true or false has no options of its own', () => {
    expect(choicesOf(sampleQuiz('en').questions[1]).map((choice) => choice.value)).toEqual(['True', 'False']);
  });
});

describe('"I don\'t know"', () => {
  it('is its own state', () => {
    const question = mcq(['A', 'B']);
    expect(offersDontKnow(question)).toBe(true);
    expect(answerState(question, DONT_KNOW)).toBe('dontKnow');
    expect(answerState(question, 'A')).toBe('answered');
    expect(answerState(question, undefined)).toBe('open');
  });
  it('is an ordinary option when the question has that text', () => {
    const question = mixedQuiz().questions[5];
    expect(offersDontKnow(question)).toBe(false);
    expect(isDontKnow(question, DONT_KNOW)).toBe(false);
    expect(answerState(question, DONT_KNOW)).toBe('answered');
  });
});

it('finds a saved answer whatever its case; an answer that matches nothing is no answer', () => {
  expect(chosenValue(sampleQuiz('en').questions[1], 'true')).toBe('True');
  expect(answerState(mcq(['A']), 'Z')).toBe('open');
});
