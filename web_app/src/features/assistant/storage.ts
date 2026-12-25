// Drafts and the question being sent, kept in this tab's sessionStorage so a reload loses nothing
// (sendStore.ts). In its own small module: AppProviders clears it when a session ends, also when
// the assistant page was never opened since the last reload.

const PREFIX = 'moein.assistant.';

export const storageKey = (userId: string) => PREFIX + userId;

/** Removes every student's assistant data from this tab, except `keep`'s. */
export function clearAssistantStorage(keep?: string) {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX) && (keep === undefined || key !== storageKey(keep))) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing was saved either.
  }
}
