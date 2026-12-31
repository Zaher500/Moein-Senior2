import { vi } from 'vitest';
import type { GoogleId } from '../features/auth/google/googleScript';

/** What Google gives for the account `sub`. */
export const makeCredential = (sub: string) => `google.${btoa(JSON.stringify({ sub, email: `${sub}@gmail.com` }))}.signature`;

/** Google's library: its button hands over `credential` when it is pressed. Null: its window is closed again. */
export function fakeGoogle(credential: string | null) {
  let callback: Parameters<GoogleId['initialize']>[0]['callback'] = () => {};
  return {
    credential,
    initialize: vi.fn<GoogleId['initialize']>((options) => void (callback = options.callback)),
    renderButton: vi.fn<GoogleId['renderButton']>(function (this: { credential: string | null }, parent) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Google';
      button.onclick = () => this.credential && callback({ credential: this.credential });
      parent.append(button);
    }),
  };
}
