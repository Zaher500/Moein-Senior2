import type { ReactElement } from 'react';
import type { IconName } from '../../shared/ui/Icon';
import type { TitleKey } from '../routeMeta';

export interface NavItem {
  to: string;
  titleKey: TitleKey;
  /** The admin panel brings its own pictures: these are in the first download. */
  icon: IconName | ReactElement;
}

/** Student navigation, in sidebar order. The router builds its shell routes from this list. */
export const MAIN_NAV: readonly NavItem[] = [
  { to: '/', titleKey: 'nav.home', icon: 'home' },
  { to: '/courses', titleKey: 'nav.courses', icon: 'libraryBooks' },
  { to: '/assistant', titleKey: 'nav.assistant', icon: 'forum' },
  { to: '/quizzes', titleKey: 'nav.quizzes', icon: 'quiz' },
  { to: '/progress', titleKey: 'nav.progress', icon: 'monitoring' },
  { to: '/study-plans', titleKey: 'nav.studyPlans', icon: 'calendarToday' },
  { to: '/transcription', titleKey: 'nav.transcription', icon: 'graphicEq' },
];

export const SETTINGS_NAV: NavItem = { to: '/settings', titleKey: 'nav.settings', icon: 'settings' };
