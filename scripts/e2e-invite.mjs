// End-to-end client-invitation smoke test against the hosted Supabase project:
// the same path a trainer and a client take in the browser, without e-mail.
//
//   trainer signs in -> send-invite (creates the invitation, returns the link)
//   -> send-invite copy-link (same link) -> client accepts the link through
//   accept-invite (account created, signed in) -> trainer sees the client as
//   active and no pending invitation.
//
// Uses the app's own modules with the PUBLIC key for everything a browser does,
// and the admin key ONLY to create the pre-confirmed test trainer and to delete
// both test users afterwards. Test addresses are dba-e2e-test+...@example.com
// (a reserved domain), which the cleanup safety net in the workflows removes.
//
// Env:
//   SUPABASE_URL           https://<ref>.supabase.co
//   SUPABASE_ANON_KEY      publishable/anon key (public)
//   SUPABASE_ADMIN_KEY     service-role/secret key (CI only, masked; never logged)
//   SUPABASE_ACCESS_TOKEN  + PROJECT_REF: optional, database checks via the Management API
//   EXPECT_BUILD           optional: X-DBA-Build every function response must carry
//
// Prints only pass/fail lines and non-secret facts. Exit code 1 on failure.
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn, signOut } from '../js/supabase/auth.js';
import { listMyClients, listMyClientInvitations } from '../js/supabase/accounts.js';
import { emailLink, sessionFromEmailLink, verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
if (!url || !anonKey || !adminKey) {
  console.error('SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_KEY are required');
  process.exit(2);
}
const expectBuild = process.env.EXPECT_BUILD || '';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const trainerEmail = `dba-e2e-test+trainer-${runId}@example.com`;
const clientEmail = `dba-e2e-test+client-${runId}@example.com`;
const trainerPassword = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const clientPassword = `E2e${randomBytes(18).toString('hex')}`;
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {string} name @param {Record<string, unknown>} body @param {string} [accessToken] */
async function callFunction(name, body, accessToken) {
  const res = await fetch(`${url}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => null);
  return { status: res.status, build: res.headers.get('x-dba-build'), payload };
}

/** @param {{ build: string | null }} response @param {string} what */
function checkBuild(response, what) {
  if (expectBuild) check(`${what}: X-DBA-Build is the deployed commit`, response.build === expectBuild, String(response.build));
  else console.log(`info  ${what}: X-DBA-Build = ${response.build ?? 'missing'}`);
}

/** @param {string} query */
async function sql(query) {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.PROJECT_REF;
  if (!token || !ref) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    console.log(`database query failed: HTTP ${res.status}`);
    return null;
  }
  return res.json();
}

const newClient = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});

let trainerId = null;
let clientId = null;
try {
  // 1. Trainer account (pre-confirmed, so no confirmation e-mail is sent).
  const created = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      email: trainerEmail,
      password: trainerPassword,
      email_confirm: true,
      user_metadata: { account_role: 'trainer', full_name: 'DBA E2E TRAINER (safe to delete)', locale: 'ru' },
    }),
  });
  trainerId = (await created.json())?.id ?? null;
  check('test trainer created', created.ok && !!trainerId);
  // Раунд 3, этап 1: inviting needs a verified trainer (a platform admin approves real ones).
  const verified = await verifyTestTrainer(url, adminHeaders, trainerId);
  console.log(`info  test trainer verification: ${verified}`);

  const trainer = newClient();
  const signed = await signIn(trainer, { email: trainerEmail, password: trainerPassword });
  const trainerToken = signed?.session?.access_token;
  check('trainer signs in', !!trainerToken);

  // 2. «Пригласить клиента»: the invitation and its link are created even
  //    when the e-mail cannot be sent (no custom SMTP on the project).
  const invite = await callFunction('send-invite', { email: clientEmail }, trainerToken);
  const invitation = invite.payload || {};
  check('send-invite creates the invitation', invite.status === 200, `HTTP ${invite.status}${invite.status !== 200 ? `: ${invitation.error ?? ''}` : ''}`);
  checkBuild(invite, 'send-invite');
  const token = /[?&]invite=([0-9a-f]{64})(?:&|$)/.exec(String(invitation.invite_url || ''))?.[1] || '';
  check('invite link carries a 64-hex token', !!token, String(invitation.invite_url || '').replace(/invite=[0-9a-f]+/, 'invite=<token>'));
  check('invitation id returned', UUID.test(String(invitation.invitation_id || '')));
  check('e-mail status reported', invitation.email_status === 'sent' || invitation.email_status === 'failed',
    `${invitation.email_status}${invitation.email_error_code ? ` (${invitation.email_error_code})` : ''}`);
  check('delivery status recorded', invitation.delivery_recorded === true);

  // 3. «Ожидают ответа»: the trainer sees the pending invitation (RLS read).
  const pending = await listMyClientInvitations(trainer);
  const row = pending.find((item) => item.id === invitation.invitation_id);
  check('trainer sees the invitation as pending', row?.status === 'pending' && row?.email === clientEmail);
  check('pending invitation link can be copied', row?.link_available === true);

  // 4. «Скопировать ссылку-приглашение»: the same link, no new e-mail.
  const copy = await callFunction('send-invite', { action: 'copy-link', invitation_id: invitation.invitation_id }, trainerToken);
  check('copy-link returns the same link', copy.status === 200 && copy.payload?.invite_url === invitation.invite_url, `HTTP ${copy.status}`);

  // 5. The client opens the link without a session. Round 3 (v2 invitation): that only e-mails the
  //    invited address — the letter's link (generate_link here) signs the client in with the e-mail
  //    confirmed, and the invitation is accepted in that session. Before the migration (v1): the
  //    old flow creates and signs in the account directly.
  const accept = await callFunction('accept-invite', {
    token,
    email: clientEmail,
    password: clientPassword,
    full_name: 'DBA E2E CLIENT (safe to delete)',
  });
  checkBuild(accept, 'accept-invite');
  let clientSession = accept.payload?.session;
  if (accept.payload?.status === 'check_email') {
    check('v2: a link opened without a session creates no account, only sends the confirmation e-mail', accept.status === 200 && !clientSession);
    const link = await emailLink(url, adminHeaders, clientEmail, invitation.invite_url);
    const session = await sessionFromEmailLink(url, anonKey, link);
    const confirmed = await callFunction('accept-invite', { token }, session.access_token);
    check('v2: accepted in the session the e-mail link gives', confirmed.status === 200 && confirmed.payload?.status === 'accepted',
      `HTTP ${confirmed.status}${confirmed.status !== 200 ? `: ${confirmed.payload?.error ?? ''}` : ''}`);
    clientSession = session;
  } else {
    check('accept-invite accepts and signs the client in',
      accept.status === 200 && accept.payload?.status === 'accepted' && !!clientSession?.access_token,
      `HTTP ${accept.status}${accept.status !== 200 ? `: ${accept.payload?.error ?? ''}` : ''}`);
  }
  if (clientSession?.access_token) {
    const { data } = await createClient(url, anonKey, { auth: { persistSession: false } }).auth.getUser(clientSession.access_token);
    clientId = data?.user?.id ?? null;
  }
  check('client account exists and is confirmed', !!clientId);

  // 6. «Активные»: the trainer now sees the client and no pending invitation.
  const clients = await listMyClients(trainer);
  const link = clients.find((item) => item.client?.id === clientId);
  check('trainer sees the client under «Активные»', link?.status === 'active' && !!link?.started_at,
    link?.client?.full_name || 'not found');
  const stillPending = await listMyClientInvitations(trainer);
  check('invitation no longer pending', !stillPending.some((item) => item.id === invitation.invitation_id));

  // 7. Ground truth: accepted, token material cleared, relationship active.
  if (UUID.test(String(invitation.invitation_id || ''))) {
    const rows = await sql(`select i.status, i.token_ciphertext is null and i.token_iv is null as token_cleared,
        tc.status::text as link_status
      from public.client_invitations i left join public.trainer_clients tc on tc.id = i.trainer_client_id
      where i.id = '${invitation.invitation_id}'`);
    if (rows) {
      const [db] = rows;
      check('database: invitation accepted, token cleared, link active',
        db?.status === 'accepted' && db?.token_cleared === true && db?.link_status === 'active', JSON.stringify(db ?? null));
    }
  }

  // 8. The link cannot be used twice.
  const again = await callFunction('accept-invite', { token, email: clientEmail, password: clientPassword });
  check('accepted link cannot be reused anonymously', again.status === 409, `HTTP ${again.status}`);

  await signOut(trainer);
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message : JSON.stringify(err));
} finally {
  for (const [label, id] of [['trainer', trainerId], ['client', clientId]]) {
    if (!id) continue;
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders });
    check(`test ${label} deleted`, del.ok);
  }
  // Safety net for a run that failed half-way (e.g. send-invite created an
  // unconfirmed auth user for the client before acceptance failed).
  const leftovers = await sql(`delete from auth.users where email in ('${trainerEmail}', '${clientEmail}') returning 1`);
  if (leftovers?.length) console.log(`deleted ${leftovers.length} leftover test user(s)`);
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll e2e invitation checks passed');
process.exit(failed ? 1 : 0);
