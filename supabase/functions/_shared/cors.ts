import { BUILD } from './build-info.ts';

const ALLOWED_ORIGINS = new Set([
  'https://dba.geepix.art',
  'https://app.fitoplatform.com',
  'https://antonapanin-gee.github.io',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

export function isAllowedOrigin(origin: string | null): boolean {
  return !origin || ALLOWED_ORIGINS.has(origin);
}

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  return {
    'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.has(origin)
      ? origin
      : 'https://dba.geepix.art',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Expose-Headers': 'X-DBA-Build',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    // Which deployed commit answered (see build-info.ts); visible in DevTools → Network.
    'X-DBA-Build': BUILD,
  };
}

export function jsonResponse(
  request: Request,
  payload: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders(request), 'Content-Type': 'application/json' },
  });
}

export function appBaseUrl(request: Request): string {
  const origin = request.headers.get('origin');
  if (!isAllowedOrigin(origin)) throw new Error('Unsupported app origin');
  if (!origin) return 'https://dba.geepix.art/';
  if (origin === 'https://antonapanin-gee.github.io') {
    return `${origin}/dba-dream-body-academy/`;
  }
  return `${origin}/`;
}
