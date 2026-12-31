import i18n from '../../i18n';
import ar from './locales/ar.json';
import en from './locales/en.json';

// Texts that only the auth pages need, loaded with them. The other auth texts are in i18n/locales, Google's in google/.
i18n.addResourceBundle('ar', 'translation', ar, true, false);
i18n.addResourceBundle('en', 'translation', en, true, false);
