'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { FormError } from '@/components/common/error-state';
import { useAuth } from '@/context/auth-context';
import { getErrorMessage, getFieldErrors } from '@/lib/api-client';
import { loginSchema, type LoginValues } from '@/lib/validations/auth';

export function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,

    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values);
      router.replace('/dashboard');
    } catch (e) {
      const fieldErrors = getFieldErrors(e);
      const known = Object.entries(fieldErrors).filter(([f]) => (["email", "password"] as string[]).includes(f));
      known.forEach(([f, message]) => setError(f as keyof LoginValues, { message }));
      setServerError(known.length ? null : getErrorMessage(e));
    }
  });

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <FormError message={serverError} />
      <Input label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
      <PasswordInput label="Password" autoComplete="current-password" error={errors.password?.message} {...register('password')} />
      <Button type="submit" loading={isSubmitting} className="w-full py-2.5">
        Sign in
      </Button>
      <p className="text-center text-sm text-slate-500">
        No account?{' '}
        <Link href="/register" className="font-medium text-brand-600 hover:underline">
          Create one
        </Link>
      </p>
    </form>
  );
}
