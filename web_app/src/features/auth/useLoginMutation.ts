import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { queryKeys } from '../../shared/api/queryClient';
import { safeRedirect } from '../../shared/lib/safeRedirect';
import type { LoginResponse } from './api';
import { loadGoogleChunk } from './LazyGoogle';
import { signIn } from './session';

/** Every way to log in (password, Google) ends the same: start the session, then go to `next` or home. `googleSub`: see signIn. */
export function useLoginMutation<Body>(send: (body: Body) => Promise<LoginResponse & { googleSub?: string }>, onError?: (error: Error) => void) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: Body) => {
      const data = await send(body);
      signIn(data.token, data.googleSub);
      return data;
    },
    onSuccess: (data) => {
      // Seed /api/me/ so the app does not show a loader right after login. Not for admins: only /api/me/ may say what they are allowed to do.
      if (data.student) queryClient.setQueryData(queryKeys.auth.me(data.user.user_id), { user: data.user, student: data.student });
      navigate(safeRedirect(params.get('next')), { replace: true });
    },
    onError,
    gcTime: 0, // the password or Google credential does not stay in the mutation cache
  });
}

export const useGoogleLogin = () => useLoginMutation(async (credential: string) => (await loadGoogleChunk()).logInWithGoogle(credential));
export type GoogleLogin = ReturnType<typeof useGoogleLogin>;
