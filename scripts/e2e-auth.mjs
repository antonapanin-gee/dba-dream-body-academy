// End-to-end auth smoke test against the hosted Supabase project.
//
// Uses the app's own modules (js/supabase/*) with the PUBLIC key, plus an
// admin key ONLY to create a pre-confirmed test user (so no confirmation
// e-mail is sent to a non-existent address) and to delete it afterwards.
//
// Env:
//   SUPABASE_URL           https://<ref>.supabase.co
//   SUPABASE_ANON_KEY      publishable/anon key (public)
//   SUPABASE_ADMIN_KEY     service-role/secret key (CI only, masked; never logged)
//   E2E_USER_ID_FILE       where to record the created user id (for cleanup)
//
// Prints only pass/fail lines and non-secret facts. Exit code 1 on failure.
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn, getSession, getMyProfile, signOut } from '../js/supabase/auth.js';
import { listExercises, countExercises } from '../js/supabase/workouts.js';
import { searchFoods } from '../js/supabase/nutrition.js';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
if (!url || !anonKey || !adminKey) {
  console.error('SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_KEY are required');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const runId = process.env.GITHUB_RUN_ID || String(Date.now());
const email = `dba-e2e-test+${runId}@example.com`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };

// Ground truth from the database via the Management API SQL endpoint (CI only;
// the access token is a masked secret): global exercises, MoveKit rows (0 before
// the import migration exists), global foods.
async function dbTruth() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.PROJECT_REF;
  if (!token || !ref) return { exercises: null, movekit: 0, foods: null };
  const query = `select
    (select count(*) from public.exercises where owner_id is null)::int as exercises,
    (select count(*) from public.exercises e where owner_id is null and to_jsonb(e)->>'source' = 'movekit')::int as movekit,
    (select count(*) from public.foods where owner_id is null)::int as foods`;
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) { console.log(`database counts failed: HTTP ${res.status}`); return { exercises: null, movekit: 0, foods: null }; }
  const [row] = await res.json();
  return row;
}
const truth = await dbTruth();
console.log(`database: ${truth.exercises} global exercises (${truth.movekit} from MoveKit), ${truth.foods} global foods`);
if (process.env.EXPECT_EXERCISES) {
  check(`database has ${process.env.EXPECT_EXERCISES} global exercises`, truth.exercises === Number(process.env.EXPECT_EXERCISES), String(truth.exercises));
}

let userId = null;
try {
  // 1. "Registration": create a confirmed user with the same metadata the
  //    app's signUp() sends (account_role, full_name, locale).
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { account_role: 'client', full_name: 'DBA E2E TEST (safe to delete)', locale: 'ru' },
    }),
  });
  const created = await res.json();
  userId = created?.id ?? null;
  if (userId && process.env.E2E_USER_ID_FILE) writeFileSync(process.env.E2E_USER_ID_FILE, userId);
  check('test user created (pre-confirmed, no e-mail sent)', res.ok && !!userId, `${email}`);

  // 2. Sign in through the app's client and auth module (public key only).
  const sb = createDbaClient({
    createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
    config: { url, anonKey },
  });
  const signed = await signIn(sb, { email, password });
  check('sign-in with email + password', !!signed?.session?.access_token);

  const session = await getSession(sb);
  check('session available', session?.user?.id === userId);

  const { data: me, error: meErr } = await sb.auth.getUser();
  check('session token accepted by Auth (getUser)', !meErr && me?.user?.email === email);

  // 3. Signup trigger provisioned the profile; RLS lets the user read it.
  const profile = await getMyProfile(sb);
  check('profile row created by signup trigger', profile?.id === userId);
  check('profile role from metadata = client', profile?.account_role === 'client');
  check('profile name from metadata', profile?.full_name === 'DBA E2E TEST (safe to delete)');

  // 4. Seeded catalogues readable under RLS by an authenticated user.
  const exCount = await countExercises(sb);
  check('all global exercises readable', exCount === truth.exercises, `${exCount} rows`);
  const page2 = await listExercises(sb, '', { limit: 10, offset: 10 });
  check('exercise paging returns a page', page2.length === Math.min(10, Math.max(0, exCount - 10)), `${page2.length} rows`);
  const found = await countExercises(sb, 'присед');
  check('exercise search by Russian name', found > 0 && found < exCount, `${found} rows`);
  if (truth.movekit > 0) {
    const en = await listExercises(sb, 'Pendlay', { limit: 5 });
    check('exercise search by original English name', en.some((e) => e.name_en === 'Pendlay Row'), en.map((e) => e.name).join(', '));
  }
  const foods = await searchFoods(sb);
  check('global foods readable', foods.length === truth.foods && foods.length === 14, `${foods.length} rows`);

  // 5. RLS: the user cannot see other clients' data / profiles beyond trainers.
  const { data: others } = await sb.from('profiles').select('id').neq('id', userId).eq('account_role', 'client');
  check('cannot list other client profiles', (others ?? []).length === 0);

  await signOut(sb);

  // 6. Anonymous (no session) access is refused.
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error: anonErr } = await anon.from('exercises').select('id').limit(1);
  check('anonymous read of exercises refused', !!anonErr, anonErr ? anonErr.code || 'error' : 'no error');
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message : JSON.stringify(err));
} finally {
  if (userId) {
    const del = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: adminHeaders });
    check('test user deleted', del.ok);
    // An error here (e.g. 42501: service_role lacks SELECT on profiles) must not
    // read as "no rows left".
    const { data: left, error: leftError } = await createClient(url, adminKey, { auth: { persistSession: false } })
      .from('profiles').select('id').eq('id', userId);
    check('profile removed with user (cascade)', !leftError && (left ?? []).length === 0,
      leftError ? `query failed: ${leftError.code || leftError.message}` : '');
  }
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll e2e auth checks passed');
process.exit(failed ? 1 : 0);
