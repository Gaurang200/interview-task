'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordChecklist } from '@/components/auth/password-checklist';
import { FormError } from '@/components/common/error-state';
import { useAuth } from '@/context/auth-context';
import { getErrorMessage, getFieldErrors } from '@/lib/api-client';
import { registerSchema, type RegisterValues } from '@/lib/validations/auth';

export function RegisterForm() {
  const { register: signUp } = useAuth();
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,

    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({ resolver: zodResolver(registerSchema) });

  const passwordValue = useWatch({ control, name: 'password' }) ?? '';

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await signUp(values);
      router.replace('/dashboard');
    } catch (e) {
      const fieldErrors = getFieldErrors(e);
      const known = Object.entries(fieldErrors).filter(([f]) => (["name", "email", "password"] as string[]).includes(f));
      known.forEach(([f, message]) => setError(f as keyof RegisterValues, { message }));
      setServerError(known.length ? null : getErrorMessage(e));
    }
  });

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <FormError message={serverError} />
      <Input label="Name" autoComplete="name" error={errors.name?.message} {...register('name')} />
      <Input label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
      <PasswordInput label="Password" autoComplete="new-password" error={errors.password?.message} {...register('password')} />
      <PasswordChecklist value={passwordValue} />
      <Button type="submit" loading={isSubmitting} className="w-full py-2.5">
        Create account
      </Button>
      <p className="text-center text-sm text-slate-500">
        Already registered?{' '}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
