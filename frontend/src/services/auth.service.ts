import { apiClient } from '@/lib/api-client';
import type { ApiSuccess, AuthPayload, User } from '@/types';
import type { LoginValues, RegisterValues } from '@/lib/validations/auth';

export const authService = {
  async login(values: LoginValues): Promise<AuthPayload> {
    const { data } = await apiClient.post<ApiSuccess<AuthPayload>>('/auth/login', values);
    return data.data;
  },
  async register(values: RegisterValues): Promise<AuthPayload> {
    const { data } = await apiClient.post<ApiSuccess<AuthPayload>>('/auth/register', values);
    return data.data;
  },
  async me(): Promise<User> {
    const { data } = await apiClient.get<ApiSuccess<{ user: User }>>('/auth/me');
    return data.data.user;
  },
};
