import 'i18next';
import type { defaultNS, resources } from './index';
// Type-only: the dev strings are typed here but bundled only with the dev-only styleguide.
import type devAr from '../features/dev/locales/ar.json';

// Type-checks translation keys: t('missing.key') is a compile error.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: typeof defaultNS;
    resources: { translation: (typeof resources)['ar']['translation'] & typeof devAr };
  }
}
