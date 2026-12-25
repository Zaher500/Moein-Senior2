import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { getSession } from '../auth/session';

/** A save on its way usually ends sooner than this: then the student just leaves. */
const ASK_AFTER_MS = 700;

/** Asks before leaving while an answer is not saved. */
export function LeaveGuard({ unsaved }: { unsaved: boolean }) {
  const { t } = useTranslation();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => unsaved && getSession() !== null && currentLocation.pathname !== nextLocation.pathname);
  const blocked = blocker.state === 'blocked';
  const [asking, setAsking] = useState(false);
  const goOn = useEffectEvent(() => blocker.proceed?.());

  useEffect(() => {
    if (!blocked) return;
    if (!unsaved) return goOn();
    const timer = setTimeout(() => setAsking(true), ASK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [blocked, unsaved]);

  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved]);

  if (!blocked || !asking) return null;
  const stay = () => {
    setAsking(false);
    blocker.reset();
  };
  return (
    <Dialog title={t('quiz.leave.title')} onClose={stay} alert>
      <p className="text-body-md text-on-surface-variant">{t('quiz.leave.body')}</p>
      <DialogActions>
        <Button variant="secondary" onClick={() => blocker.proceed()}>
          {t('quiz.leave.leave')}
        </Button>
        <Button onClick={stay} data-autofocus>
          {t('quiz.leave.stay')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
