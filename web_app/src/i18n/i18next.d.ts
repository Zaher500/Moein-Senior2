import 'i18next';
import type { defaultNS, resources } from './index';
// Type-only: these strings are typed here but bundled with their own chunk (the assistant, the quiz pages, progress, study plans, settings, the bell, recordings, the home page, the admin panel, Google login, the
// dev-only styleguide).
import type assistantAr from '../features/assistant/locales/ar.json';
import type quizzesAr from '../features/quizzes/locales/ar.json';
import type quizFormsAr from '../features/quizzes/locales/forms.ar.json';
import type progressAr from '../features/progress/locales/ar.json';
import type plansAr from '../features/plans/locales/ar.json';
import type newPlanAr from '../features/plans/locales/new.ar.json';
import type settingsAr from '../features/settings/locales/ar.json';
import type notificationsAr from '../features/notifications/locales/ar.json';
import type recordingsAr from '../features/recordings/locales/ar.json';
import type homeAr from '../features/home/locales/ar.json';
import type adminAr from '../features/admin/locales/ar.json';
import type adminLogsAr from '../features/admin/locales/logs.ar.json';
import type authAr from '../features/auth/locales/ar.json';
import type googleAr from '../features/auth/locales/google.ar.json';
import type resetAr from '../features/auth/locales/reset.ar.json';
import type devAr from '../features/dev/locales/ar.json';

// Type-checks translation keys: t('missing.key') is a compile error.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: typeof defaultNS;
    resources: { translation: (typeof resources)['ar']['translation'] & typeof assistantAr & typeof quizzesAr & typeof quizFormsAr & typeof progressAr & typeof plansAr & typeof newPlanAr & typeof settingsAr & typeof notificationsAr & typeof recordingsAr & typeof homeAr & typeof adminAr & typeof adminLogsAr & typeof authAr & typeof googleAr & typeof resetAr & typeof devAr };
  }
}
