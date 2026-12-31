import { createBrowserRouter, type RouteObject } from 'react-router';
import { listenForBack } from '../shared/lib/backCloses';
import { trackInAppNavigation } from '../shared/lib/usePageEnter';
import { adminRoute } from '../features/admin/adminRoute';
import { RequireAuth, RequireGuest } from '../features/auth/guards';
import { PageChunkLoader } from './boot/FullPageLoader';
import { RouteErrorPage } from './errors/ErrorPage';
import { RootLayout } from './RootLayout';
import type { RouteHandle } from './routeMeta';
import { MAIN_NAV, SETTINGS_NAV } from './shell/navItems';

// Not used here. The menu and the calendar share it, in two chunks: from here it is in the entry file, and not one
// more small request for every page (Lighthouse 95 instead of 96 on the home page).
export { trapTab } from '../shared/lib/focusable';
// The same for the study plans, the new plan and Settings.
export { Fold } from '../shared/ui/Fold';

// Pages load lazily, one chunk per area, so the login page does not download the shell and the
// shell does not download the auth forms. Guards, session and API code stay in the main chunk.
const authChunk = () => import('../features/auth/pages');
const shellChunk = () => import('./shell');
const coursesChunk = () => import('../features/courses/coursesChunk');
const assistantChunk = () => import('../features/assistant/assistantChunk');
const quizzesChunk = () => import('../features/quizzes/quizzesChunk');
const progressChunk = () => import('../features/progress/progressChunk');
const plansChunk = () => import('../features/plans/plansChunk');
const newPlanChunk = () => import('../features/plans/newPlanChunk');
const settingsChunk = () => import('../features/settings/settingsChunk');
const recordingsChunk = () => import('../features/recordings/recordingsChunk');
const homeChunk = () => import('../features/home/homeChunk');
const handle = (titleKey: RouteHandle['titleKey']): RouteHandle => ({ titleKey });

const navPages: Record<string, RouteObject['lazy']> = {
  '/': async () => ({ Component: (await homeChunk()).HomePage }),
  '/courses': async () => ({ Component: (await coursesChunk()).MyCoursesPage }),
  '/assistant': async () => ({ Component: (await assistantChunk()).AssistantPage }),
  '/quizzes': async () => ({ Component: (await quizzesChunk()).QuizzesPage }),
  '/progress': async () => ({ Component: (await progressChunk()).ProgressPage }),
  '/study-plans': async () => ({ Component: (await plansChunk()).PlansPage }),
  '/transcription': async () => ({ Component: (await recordingsChunk()).RecordingsPage }),
};

// One route with and without a conversation: the page stays mounted when moving between them.
const routePaths: Partial<Record<string, string>> = { '/assistant': '/assistant/:conversationId?' };

const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: '/dev/styleguide',
        lazy: async () => ({ Component: (await import('../features/dev/StyleguidePage')).default }),
      },
    ]
  : [];

export const routes: RouteObject[] = [
  {
    Component: RootLayout,
    errorElement: <RouteErrorPage />,
    HydrateFallback: PageChunkLoader,
    children: [
      {
        element: <RequireGuest />,
        children: [
          {
            lazy: async () => ({ Component: (await authChunk()).AuthLayout }),
            children: [
              { path: '/login', handle: handle('auth.login.title'), lazy: async () => ({ Component: (await authChunk()).LoginPage }) },
              { path: '/signup', handle: handle('auth.signup.title'), lazy: async () => ({ Component: (await authChunk()).SignupPage }) },
              {
                path: '/verify-email',
                handle: handle('auth.verify.title'),
                lazy: async () => ({ Component: (await authChunk()).VerifyEmailPage }),
              },
              {
                path: '/forgot-password',
                handle: handle('passwordReset.request.title'),
                lazy: async () => ({ Component: (await authChunk()).ForgotPasswordPage }),
              },
              {
                path: '/reset-password',
                handle: handle('passwordReset.choose.title'),
                lazy: async () => ({ Component: (await authChunk()).ResetPasswordPage }),
              },
            ],
          },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            // Student shell; admins are redirected to /admin by AppShell.
            lazy: async () => ({ Component: (await shellChunk()).AppShell }),
            children: [
              ...MAIN_NAV.map(
                (item): RouteObject => ({
                  path: routePaths[item.to] ?? item.to,
                  handle: handle(item.titleKey),
                  lazy: navPages[item.to],
                }),
              ),
              { path: '/courses/:courseId', handle: handle('nav.courses'), lazy: async () => ({ Component: (await coursesChunk()).CoursePage }) },
              // The lecture page comes in the next checkpoint of this card.
              {
                path: '/courses/:courseId/lectures/:lectureId',
                handle: handle('nav.courses'),
                lazy: async () => ({ Component: (await coursesChunk()).LecturePage }),
              },
              { path: '/quizzes/:quizId', handle: handle('nav.quizzes'), lazy: async () => ({ Component: (await quizzesChunk()).QuizPage }) },
              {
                path: '/quizzes/:quizId/results/:attemptId',
                handle: handle('nav.quizzes'),
                lazy: async () => ({ Component: (await quizzesChunk()).ResultPage }),
              },
              { path: '/study-plans/new', handle: handle('nav.studyPlans'), lazy: async () => ({ Component: (await newPlanChunk()).NewPlanPage }) },
              { path: '/study-plans/jobs/:jobId', handle: handle('nav.studyPlans'), lazy: async () => ({ Component: (await newPlanChunk()).JobPage }) },
              { path: '/study-plans/:planId', handle: handle('nav.studyPlans'), lazy: async () => ({ Component: (await plansChunk()).PlanPage }) },
              { path: '/transcription/:jobId', handle: handle('nav.transcription'), lazy: async () => ({ Component: (await recordingsChunk()).RecordingPage }) },
              {
                path: SETTINGS_NAV.to,
                handle: handle(SETTINGS_NAV.titleKey),
                lazy: async () => ({ Component: (await settingsChunk()).SettingsPage }),
              },
            ],
          },
          adminRoute,
        ],
      },
      ...devRoutes,
      {
        path: '*',
        handle: handle('notFound.title'),
        lazy: async () => ({ Component: (await import('./NotFoundPage')).NotFoundPage }),
      },
    ],
  },
];

export function createAppRouter() {
  listenForBack();
  const router = createBrowserRouter(routes);
  trackInAppNavigation(router);
  return router;
}
