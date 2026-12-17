import { useTranslation } from 'react-i18next';
import { Button } from '../../shared/ui/Button';
import { signOut } from './session';

/** Client-side logout: the backend has no logout endpoint (the token stays valid until it expires). */
export function LogoutButton() {
  const { t } = useTranslation();
  return (
    <Button variant="secondary" icon="logout" onClick={() => signOut('manual')}>
      {t('auth.logout')}
    </Button>
  );
}
