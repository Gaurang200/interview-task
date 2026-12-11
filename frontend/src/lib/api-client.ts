import axios, { AxiosError } from 'axios';
import { env } from '@/config/env';
import { tokenStorage } from '@/lib/token';
import type { ApiErrorBody } from '@/types';

export const UNAUTHORIZED_EVENT = 'viralens:unauthorized';

export const apiClient = axios.create({
  baseURL: env.apiUrl,
  timeout: 30_000,
  headers: { 'Content-Type': 'application/json' },
});

apiClient.interceptors.request.use((config) => {
  const token = tokenStorage.get();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

apiClient.interceptors.response.use(
  (res) => res,
  (error: AxiosError<ApiErrorBody>) => {
    // Expired/invalid session: let the AuthProvider clear state and redirect.
    // Login/register legitimately return 401 for bad credentials, so skip those.
    const url = error.config?.url ?? '';
    const isAuthForm = url.includes('/auth/login') || url.includes('/auth/register');
    if (error.response?.status === 401 && !isAuthForm && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    return Promise.reject(error);
  },
);

/** Turns any thrown value into a user-presentable message. */
export function getErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError<ApiErrorBody>(error)) {
    if (!error.response) return 'Cannot reach the server. Check your connection.';
    return error.response.data?.error?.message ?? fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

/** Field-level validation errors returned by the API (`error.details`), keyed by field name. */
export function getFieldErrors(error: unknown): Record<string, string> {
  if (!axios.isAxiosError<ApiErrorBody>(error)) return {};
  const out: Record<string, string> = {};
  for (const d of error.response?.data?.error?.details ?? []) {
    const field = d.path.split('.').pop();
    if (field && !out[field]) out[field] = d.message;
  }
  return out;
}
