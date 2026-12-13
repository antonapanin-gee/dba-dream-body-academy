import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

export function createServiceClient() {
  return createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createAnonClient() {
  return createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function getRequestUser(request: Request) {
  const authorization = request.headers.get('authorization');
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error('Invalid authorization header');
  if (match[1] === requiredEnv('SUPABASE_ANON_KEY')) return null;
  const { data, error } = await createAnonClient().auth.getUser(match[1]);
  if (error || !data.user) throw new Error('Invalid or expired session');
  return data.user;
}
