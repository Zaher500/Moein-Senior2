import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router';
import { logOut } from '../../features/auth/logOut';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import { Logo } from '../../shared/ui/Logo';
import { MAIN_NAV, SETTINGS_NAV, type NavItem } from './navItems';

const itemClass = 'flex items-center gap-3 rounded-md px-3 py-2.5 text-label-lg transition-colors duration-(--motion-state) ease-state in-data-moved:transition-none';
const idleClass = 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface';

interface SidebarContentProps {
  onNavigate?: () => void;
  items?: readonly NavItem[];
  /** Below the line, with Log out. */
  last?: NavItem;
  /** Under the name. */
  tagline?: 'app.tagline' | 'admin.title';
}

/** Logo, main navigation, Settings and Log out. Used by the desktop sidebar and the drawer. */
export function SidebarContent({ onNavigate, items = MAIN_NAV, last = SETTINGS_NAV, tagline = 'app.tagline' }: SidebarContentProps) {
  const { t } = useTranslation();
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // The colours fade on hover, but another page's item is marked at once, with the title in the header:
  // while the new page is being drawn a fade stands still, and the old item stayed marked.
  useLayoutEffect(() => {
    const node = nav.current!;
    node.dataset.moved = '';
    // Until the new colours have been drawn once.
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => delete node.dataset.moved)));
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
  const renderItem = (item: NavItem) => (
    <li key={item.to}>
      <NavLink
        to={item.to}
        end={item.to === '/'}
        onClick={onNavigate}
        // NavLink sets aria-current="page" on the active item.
        className={({ isActive }) => cn(itemClass, isActive ? 'bg-primary-container text-on-primary-container' : idleClass)}
      >
        {typeof item.icon === 'string' ? <Icon name={item.icon} /> : item.icon}
        <span>{t(item.titleKey)}</span>
      </NavLink>
    </li>
  );

  return (
    // The whole sidebar (brand, sections, log out) is one navigation landmark.
    <nav ref={nav} aria-label={t('nav.label')} className="flex h-full flex-col gap-6">
      <div className="px-2">
        <Logo name={t('app.name')} tagline={t(tagline)} />
      </div>
      <div className="flex flex-1 flex-col justify-between gap-6">
        <ul className="flex flex-col gap-1">{items.map(renderItem)}</ul>
        <ul className="flex flex-col gap-1 border-t border-outline-variant pt-4">
          {renderItem(last)}
          <li>
            <button type="button" onClick={() => void logOut()} className={cn(itemClass, idleClass, 'w-full text-start')}>
              <Icon name="logout" />
              <span>{t('auth.logout')}</span>
            </button>
          </li>
        </ul>
      </div>
    </nav>
  );
}
