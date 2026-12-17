import { useTranslation } from 'react-i18next';
import { RouterProvider } from 'react-router/dom';
import { ToastProvider } from '../shared/ui/Toast';
import { router } from './router';

export function App() {
  const { t } = useTranslation();
  return (
    <ToastProvider dismissLabel={t('common.dismiss')}>
      <RouterProvider router={router} />
    </ToastProvider>
  );
}
