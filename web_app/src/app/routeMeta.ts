import { useMatches } from 'react-router';

/** Translation keys a route can use as its page title (header h1 in the shell, document title). */
export type TitleKey =
  | 'nav.home'
  | 'nav.courses'
  | 'nav.assistant'
  | 'nav.quizzes'
  | 'nav.progress'
  | 'nav.studyPlans'
  | 'nav.transcription'
  | 'nav.settings'
  | 'auth.login.title'
  | 'auth.signup.title'
  | 'auth.verify.title'
  | 'passwordReset.request.title'
  | 'passwordReset.choose.title'
  | 'admin.title'
  | 'admin.password'
  | 'admin.students'
  | 'admin.admins'
  | 'admin.courses'
  | 'admin.logs'
  | 'admin.account'
  | 'notFound.title';

/** Put on a route object as `handle`. */
export interface RouteHandle {
  titleKey: TitleKey;
}

/** Title key of the deepest matched route that has one. */
export function usePageTitleKey(): TitleKey | undefined {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const handle = matches[i].handle as Partial<RouteHandle> | undefined;
    if (handle?.titleKey) return handle.titleKey;
  }
  return undefined;
}
