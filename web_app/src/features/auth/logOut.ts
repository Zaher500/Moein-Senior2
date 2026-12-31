import { forgetPlans, writeDraft } from '../plans/deviceStorage';
import { clearQuizStorage, unsavedAttempts } from '../quizzes/deviceStorage';
import { getSession, signOut } from './session';

/** Shows the "answers not saved yet" step (LogoutHost). Rejects when its code cannot be loaded. */
let askFirst: (() => Promise<void>) | null = null;
export function setLogoutStep(step: typeof askFirst) {
  askFirst = step;
}

/** Ends the session. What this browser keeps of the student's quizzes goes too, unless `keep`; and the choices for a new study plan. */
export function finishLogout({ keep = false } = {}) {
  const userId = getSession()?.claims.userId;
  signOut('manual');
  if (!userId) return;
  writeDraft(userId, null);
  if (!keep) clearQuizStorage(userId);
}

/** The account is deleted: nothing of it stays in this browser. (The language and the theme belong to the browser.) */
export function forgetStudent(userId: string) {
  forgetPlans(userId);
  try {
    sessionStorage.removeItem('moein.passwordReset'); // passwordReset.ts, which is not in the entry file
  } catch {
    // ignore
  }
  clearQuizStorage(userId, { waiting: true });
}

/** The student pressed "Log out". Answers that were not sent yet get one more try first. */
export async function logOut() {
  const userId = getSession()?.claims.userId;
  if (!userId || !unsavedAttempts(userId).length) return finishLogout();
  try {
    if (!askFirst) throw new Error('No logout step');
    await askFirst();
  } catch {
    // Offline before that code was ever loaded: nobody was warned, so nothing is deleted.
    finishLogout({ keep: true });
  }
}
