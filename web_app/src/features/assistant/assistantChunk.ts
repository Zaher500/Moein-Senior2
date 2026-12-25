// Entry of the lazily loaded assistant chunk (see app/router.tsx). Its file name names the built
// chunk (assistantChunk-*.js), which .size-limit.json measures on its own.
import './assistantI18n';
import { preloadAnswerText } from './AnswerView';

// Opened at a conversation: its answers need this code, so it does not wait for the page to start.
if (/^\/assistant\/[^/]/.test(window.location.pathname)) preloadAnswerText();

export { AssistantPage } from './AssistantPage';
