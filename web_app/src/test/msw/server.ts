import { setupServer } from 'msw/node';
import { courseHandlers } from './courses';
import { handlers } from './handlers';

export const server = setupServer(...handlers, ...courseHandlers);
