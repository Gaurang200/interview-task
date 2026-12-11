/** Single, validated access point for public env vars. Never read process.env elsewhere. */
export const env = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000/api',
  appName: process.env.NEXT_PUBLIC_APP_NAME ?? 'ViralLens',
  /** Client-side pre-check only; keep in sync with the backend's MAX_UPLOAD_MB (the server stays authoritative). */
  maxUploadMb: Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB) || 20,
} as const;
