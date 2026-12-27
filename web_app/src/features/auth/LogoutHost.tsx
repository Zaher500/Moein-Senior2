import { useEffect, useState, type ComponentType } from 'react';
import { setLogoutStep } from './logOut';

/** Logging out with quiz answers that are not saved yet: its dialog loads only then. It comes with the quiz
 * pages, where such answers are made: so it is there already when the connection is not. */
export function LogoutHost() {
  const [Step, setStep] = useState<ComponentType<{ onClose: () => void }> | null>(null);
  useEffect(() => {
    setLogoutStep(async () => {
      const { LogoutWithUnsaved } = await import('../quizzes/quizzesChunk');
      setStep(() => LogoutWithUnsaved);
    });
    return () => setLogoutStep(null);
  }, []);
  return Step && <Step onClose={() => setStep(null)} />;
}
