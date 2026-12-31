import i18n from '../../i18n';
import ar from './locales/reset.ar.json';
import en from './locales/reset.en.json';

// The texts of "Forgot password" ship with the auth pages, merged into the main namespace.
i18n.addResourceBundle('ar', 'translation', ar, true, false);
i18n.addResourceBundle('en', 'translation', en, true, false);
