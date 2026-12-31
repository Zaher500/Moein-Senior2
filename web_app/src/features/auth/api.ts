import { request } from '../../shared/api/client';
import type { Role } from './session';

// Account service endpoints, through the gateway. Shapes read from
// Account_User_service/account/views.py (development @ aeae91b).

export interface AccountUser {
  user_id: string;
  username: string;
  email: string;
  phone: string | null;
  role: Role;
  must_change_password: boolean;
  /** Only in GET /api/me/. */
  created_at?: string;
}

export interface StudentRef {
  student_id: string;
}

export interface LoginResponse {
  message: string;
  token: string;
  user: AccountUser;
  student: StudentRef | null;
}

export interface MeResponse {
  user: AccountUser;
  student: StudentRef | null;
}

export interface SignupRequest {
  username: string;
  email: string;
  /** Always sent: a missing key makes the backend answer 500. "" is allowed. */
  phone: string;
  password: string;
  password_confirm: string;
}

export interface OtpSentResponse {
  message: string;
  email: string;
}

export interface VerifyOtpResponse {
  message: string;
  user: { user_id: string; username: string; email: string };
  student: StudentRef;
}

export function login(body: { username: string; password: string }): Promise<LoginResponse> {
  return request('/api/login/', { method: 'POST', json: body, auth: false });
}

export function signup(body: SignupRequest): Promise<OtpSentResponse> {
  return request('/api/signup/', { method: 'POST', json: body, auth: false });
}

export function verifyOtp(body: { email: string; otp: string }): Promise<VerifyOtpResponse> {
  return request('/api/verify-otp/', { method: 'POST', json: body, auth: false });
}

export function resendOtp(body: { email: string }): Promise<OtpSentResponse> {
  return request('/api/resend-otp/', { method: 'POST', json: body, auth: false });
}

/** 202 whether the email has an account or not. Asking again sends a new code, and the old one stops working. */
export function forgotPassword(body: { email: string }): Promise<{ message: string }> {
  return request('/api/forgot-password/', { method: 'POST', json: body, auth: false });
}

/** No token comes back: the student logs in with the new password. */
export function resetPassword(body: { email: string; otp: string; new_password: string; confirm_password: string }): Promise<{ message: string }> {
  return request('/api/reset-password/', { method: 'POST', json: body, auth: false });
}

export type AccountChanges = Partial<Pick<SignupRequest, 'username' | 'email' | 'phone' | 'password' | 'password_confirm'>>;

/** Only what is sent changes. The server does not ask for the current password, and every session stays valid. */
export function editAccount(json: AccountChanges): Promise<{ user: Pick<AccountUser, 'user_id' | 'username' | 'email' | 'phone'> }> {
  return request('/api/edit/', { method: 'PATCH', json });
}

/** The gateway gives up after 60 s, so its answer comes first. The server does not ask for the password. */
export function deleteAccount(): Promise<unknown> {
  return request('/api/delete/', { method: 'DELETE', timeoutMs: 75_000 });
}

export function getMe(signal?: AbortSignal): Promise<MeResponse> {
  return request('/api/me/', { signal });
}
