import i18n from '../../i18n';
import ar from './locales/ar.json';
import en from './locales/en.json';

// The pages' texts ship with their lazy chunk, merged into the main namespace (as the quizzes' do).
i18n.addResourceBundle('ar', 'translation', ar, true, false);
i18n.addResourceBundle('en', 'translation', en, true, false);
