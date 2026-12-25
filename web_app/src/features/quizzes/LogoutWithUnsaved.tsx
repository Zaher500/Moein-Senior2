import './quizzesI18n';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Dialog, DialogActions } from '../../shared/ui/Dialog';
import { finishLogout } from '../auth/logOut';
import { sendUnsavedAnswers } from './attemptStore';

/** Sent quickly: the student is logged out without ever seeing a dialog. */
const SHOW_AFTER_MS = 400;

/** "Log out" with answers the server does not have: sends them, and asks only if that fails. */
export function LogoutWithUnsaved({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'quiet' | 'sending' | 'failed'>('quiet');
  const onSent = useEffectEvent((sent: boolean) => {
    if (!sent) return setState('failed');
    onClose();
    finishLogout();
  });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => setState((now) => (now === 'quiet' ? 'sending' : now)), SHOW_AFTER_MS);
    void sendUnsavedAnswers().then((sent) => {
      if (current) onSent(sent);
    });
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [round]);

  if (state === 'quiet') return null;
  const failed = state === 'failed';
  return (
    <Dialog title={t(failed ? 'quiz.logout.title' : 'quiz.logout.sending')} onClose={onClose} alert>
      {failed ? (
        <Banner tone="warning">{t('quiz.logout.text')}</Banner>
      ) : (
        <p role="status" className="text-body-md text-on-surface-variant">
          {t('quiz.logout.wait')}
        </p>
      )}
      <DialogActions>
        <Button variant="secondary" onClick={onClose} data-autofocus>
          {t('common.cancel')}
        </Button>
        {failed && (
          <Button
            variant="dangerOutline"
            onClick={() => {
              onClose();
              finishLogout();
            }}
          >
            {t('quiz.logout.anyway')}
          </Button>
        )}
        <Button
          icon="refresh"
          loading={!failed}
          onClick={() => {
            setState('sending');
            setRound((n) => n + 1);
          }}
        >
          {t('common.retry')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
