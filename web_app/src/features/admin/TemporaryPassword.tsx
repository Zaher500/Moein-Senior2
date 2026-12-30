import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import type { NewAdmin } from './AddAdminDialog';

/**
 * The only time the temporary password is seen: the server keeps no copy that can be read. It is only in the memory
 * of this window. Every way to close it (×, Escape, a press outside, Back) asks first.
 */
export function TemporaryPassword({ admin, onClose }: { admin: NewAdmin; onClose: () => void }) {
  const { t } = useTranslation();
  const [copy, setCopy] = useState<'copied' | 'failed'>();
  const [asking, setAsking] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const shown = useRef<HTMLElement>(null);

  useEffect(() => {
    if (asking) back.current?.focus();
  }, [asking]);
  // Closing the tab or loading the page again: the browser asks.
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(admin.password);
      setCopy('copied');
    } catch {
      setCopy('failed');
      if (shown.current) getSelection()?.selectAllChildren(shown.current);
    }
  };

  return (
    <Dialog title={t('adminPanel.temporary.title')} onClose={() => setAsking(true)} asksFirst>
      <p className="text-body-md text-on-surface">{t('adminPanel.temporary.text', { name: admin.username })}</p>
      <div className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface-container-low p-4">
        <code ref={shown} dir="ltr" className="text-center text-body-lg text-on-surface select-all [overflow-wrap:anywhere]">
          {admin.password}
        </code>
        <Button variant={asking ? 'secondary' : 'primary'} icon={copy === 'copied' ? 'check' : 'contentCopy'} onClick={() => void onCopy()} data-autofocus="">
          {t(copy === 'copied' ? 'adminPanel.temporary.copied' : 'adminPanel.temporary.copy')}
        </Button>
        <p role="status" className="text-center text-body-sm text-on-surface-variant empty:hidden">
          {copy === 'failed' && t('adminPanel.temporary.copyFailed')}
        </p>
      </div>
      {asking ? (
        <>
          <Banner tone="error">{t('adminPanel.temporary.sure')}</Banner>
          <DialogActions>
            <Button ref={back} variant="secondary" onClick={() => setAsking(false)}>
              {t('adminPanel.temporary.back')}
            </Button>
            <Button variant="danger" onClick={onClose}>
              {t('adminPanel.temporary.close')}
            </Button>
          </DialogActions>
        </>
      ) : (
        <>
          <Banner tone="warning">{t('adminPanel.temporary.once')}</Banner>
          <DialogActions>
            <Button variant="secondary" onClick={() => setAsking(true)}>
              {t('common.close')}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
