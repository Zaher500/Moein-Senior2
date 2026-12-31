import i18n from '../../i18n';
import ar from './locales/ar.json';
import en from './locales/en.json';

// The Google login texts, loaded with the auth pages. The other auth texts are in i18n/locales.
i18n.addResourceBundle('ar', 'translation', ar, true, false);
i18n.addResourceBundle('en', 'translation', en, true, false);
