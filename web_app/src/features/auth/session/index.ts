import { configureApiClient } from '../../../shared/api/client';
import { getSession, handleUnauthorized } from './sessionStore';

export * from './sessionStore';
export type { Role, TokenClaims } from './jwt';

/** Gives the API client the token and the 401 handler. Call once at startup (and in test setup). */
export function connectApiToSession(): void {
  configureApiClient({
    getToken: () => getSession()?.token ?? null,
    onUnauthorized: handleUnauthorized,
  });
}
