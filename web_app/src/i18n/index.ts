import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ar from './locales/ar.json';
import en from './locales/en.json';
import { getPreferences, subscribePreferences, type Language } from '../theme/preferences';

export const defaultNS = 'translation';
export const resources = {
  ar: { translation: ar },
  en: { translation: en },
} as const;

// Translations are bundled, so init is synchronous and no Suspense boundary is needed.
void i18n.use(initReactI18next).init({
  resources,
  lng: getPreferences().lang,
  fallbackLng: 'ar',
  supportedLngs: ['ar', 'en'],
  defaultNS,
  initAsync: false,
  interpolation: { escapeValue: false }, // React already escapes output
  react: { useSuspense: false },
});

// Language is owned by the preferences store; i18next follows it.
subscribePreferences(() => {
  const { lang } = getPreferences();
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
});

/** Intl locale for numbers and dates. Arabic keeps Western digits, as in the design. */
export function intlLocale(lang: Language): string {
  return lang === 'ar' ? 'ar-u-nu-latn' : 'en';
}

export default i18n;
