const KEY = 'viralens.token';

const isBrowser = () => typeof window !== 'undefined';

export const tokenStorage = {
  get: (): string | null => (isBrowser() ? window.localStorage.getItem(KEY) : null),
  set: (token: string): void => {
    if (isBrowser()) window.localStorage.setItem(KEY, token);
  },
  clear: (): void => {
    if (isBrowser()) window.localStorage.removeItem(KEY);
  },
};
