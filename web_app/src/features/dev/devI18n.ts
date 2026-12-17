import i18n from '../../i18n';
import devAr from './locales/ar.json';
import devEn from './locales/en.json';

// Styleguide strings ship only with the dev-only styleguide chunk, merged into the main namespace.
i18n.addResourceBundle('ar', 'translation', devAr, true, false);
i18n.addResourceBundle('en', 'translation', devEn, true, false);
