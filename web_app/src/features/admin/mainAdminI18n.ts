import i18n from '../../i18n';
import ar from './locales/logs.ar.json';
import en from './locales/logs.en.json';

// The logs' texts: only the main admin downloads them.
i18n.addResourceBundle('ar', 'translation', ar, true, false);
i18n.addResourceBundle('en', 'translation', en, true, false);
