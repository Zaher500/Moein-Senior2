// The windows that make a quiz: a file of their own, loaded when one is about to be opened (loadForms), so
// that the pages of a quiz are lighter without them.
import './formsI18n';

export { CreateQuizDialog } from './CreateQuizDialog';
export { NewQuizDialog } from './NewQuizDialog';

// Not used by them: like this it stays in the file of small parts all areas share (see quizzesChunk.ts).
export { useMutation } from '@tanstack/react-query';
