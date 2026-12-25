// The ChatBot answers some failures with a fixed sentence, saved as a normal assistant message (201,
// no code). They are matched exactly, so an answer that only mentions such words stays an answer,
// and "your lectures don't cover this" is a real answer. Sources, in AI_ChatBot_service/ChatBot/services/:
//   failed       chat_orchestrator.py, generate_answer()
//   search       evidence_policy.py, SEARCH_UNAVAILABLE_REPLY (English and Arabic)
//   refused      claude_chat.py, REFUSAL_TEXT
// If a sentence changes there, change it here.

export type AnswerFailure = 'failed' | 'search' | 'refused';

const SENTENCES: Record<string, AnswerFailure> = {
  "Sorry, I couldn't generate a response right now. Please try again.": 'failed',
  'Searching your lectures is unavailable right now. Please try again in a moment.': 'search',
  'البحث في محاضراتك غير متاح حاليًا. يرجى المحاولة مرة أخرى بعد قليل.': 'search',
  "Sorry, I can't help with that request.": 'refused',
};

/** Why this answer is not an answer, or null. An empty one is a failure too (the model wrote nothing). */
export function answerFailure(content: string): AnswerFailure | null {
  const text = content.trim();
  if (!text) return 'failed';
  return Object.hasOwn(SENTENCES, text) ? SENTENCES[text] : null;
}

/** What the page says in its place. */
export const failureText = {
  failed: 'assistant.problem.failed',
  search: 'assistant.problem.search',
  refused: 'assistant.problem.refused',
} as const satisfies Record<AnswerFailure, string>;
