import { describe, expect, it } from 'vitest';
import { createQuizServer, mixedQuiz, sampleQuiz, type ServerQuiz } from '../../test/quizServer';
import type { ResultData } from './api';
import { resultOf, sentenceOf } from './attemptResult';
import { DONT_KNOW } from './choices';

const quiz = sampleQuiz('en');
const submitted = (of: ServerQuiz, answers: Array<string | null>) => {
  const server = createQuizServer([of]);
  const id = server.attempt(of, answers, true);
  return (server.handle('GET', `/api/quiz/attempts/${id}/result/`)!.body as { data: ResultData }).data;
};

describe('resultOf', () => {
  it("is in the quiz's order, whatever order the server answers in", () => {
    const data = submitted(quiz, ['right', 'wrong', DONT_KNOW, 'right', 'right']);
    const result = resultOf({ ...data, results: [...data.results].reverse() });
    expect(result.items.map((item) => item.id)).toEqual(quiz.questions.map((question) => question.question_id));
    expect(result.items.map((item) => item.outcome)).toEqual(['right', 'wrong', 'dontKnow', 'right', 'right']);
    expect(result).toMatchObject({ percentage: 60, score: 3, total: 5 });
  });
  it('a question without a saved answer is unanswered, not wrong', () => {
    expect(resultOf(submitted(quiz, ['right', null, 'wrong'])).items.map((item) => [item.outcome, item.selected === null])).toEqual([
      ['right', false],
      ['unanswered', true],
      ['wrong', false],
      ['unanswered', true],
      ['unanswered', true],
    ]);
  });
  it('"I don\'t know" as a real option is an ordinary answer', () => {
    const mixed = mixedQuiz();
    expect(resultOf(submitted(mixed, Array(7).fill('right'))).items[5].outcome).toBe('right');
  });
  it('an answer the server could only keep the start of is shown whole', () => {
    const mixed = mixedQuiz();
    const [long] = mixed.questions[0].options;
    expect(long.length).toBeGreaterThan(255);
    expect(resultOf(submitted(mixed, Array(7).fill('right'))).items[0]).toMatchObject({ outcome: 'right', selected: long, correct: long });
  });
});

it.each([
  [100, 'all'],
  [99, 'high'],
  [90, 'high'],
  [80, 'good'],
  [75, 'good'],
  [74, 'middle'],
  [60, 'middle'], // three of five: "little is left" is not true
  [40, 'middle'],
  [39, 'low'],
  [0, 'low'],
])('%i%%: the sentence is "%s"', (percentage, sentence) => {
  expect(sentenceOf(percentage)).toBe(`quiz.result.${sentence}`);
});
