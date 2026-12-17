import type { IconName } from '../../shared/ui/Icon';
import type { TitleKey } from '../routeMeta';

export interface NavItem {
  to: string;
  titleKey: TitleKey;
  icon: IconName;
  /** Not built yet: rendered by the shared "coming soon" page. */
  comingSoon?: boolean;
}

/** Student navigation, in sidebar order. The router builds its shell routes from this list. */
export const MAIN_NAV: readonly NavItem[] = [
  { to: '/', titleKey: 'nav.home', icon: 'home' },
  { to: '/courses', titleKey: 'nav.courses', icon: 'libraryBooks', comingSoon: true },
  { to: '/assistant', titleKey: 'nav.assistant', icon: 'forum', comingSoon: true },
  { to: '/quizzes', titleKey: 'nav.quizzes', icon: 'quiz', comingSoon: true },
  { to: '/progress', titleKey: 'nav.progress', icon: 'monitoring', comingSoon: true },
  { to: '/study-plans', titleKey: 'nav.studyPlans', icon: 'calendarToday', comingSoon: true },
  { to: '/transcription', titleKey: 'nav.transcription', icon: 'graphicEq', comingSoon: true },
];

export const SETTINGS_NAV: NavItem = { to: '/settings', titleKey: 'nav.settings', icon: 'settings' };
