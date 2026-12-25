// Live e-mail delivery check (DBA-M12/M01 Resend, 2026-12-18), against the hosted project
// AFTER the workflow tasks set-smtp and set-email-change:
//
//   1. registration — the app's signUp() for a new trainer: Auth sends the confirmation letter
//      through the custom SMTP (smtp.resend.com) without an SMTP error;
//   2. e-mail change — requestEmailChange() from account.html's form: one letter, to the NEW
//      address only (the current address keeps signing in until the link is opened);
//   3. invitation — send-invite answers email_status "sent" (Auth «invite» letter);
//   5. password reset — requestPasswordReset() from account.html's «Забыли пароль?»: the
//      recovery letter is sent to a pre-confirmed user;
//   (before 1 and 5: the letters in effect are the Russian ones — subject and body read back)
//   4. unread digest — trainer writes to the client; the pg_cron tick calls notify-unread, which
//      sends one Resend e-mail and marks the notification emailed; a second message inside the
//      same hour is NOT e-mailed again.
//
// Every recipient is Resend's test inbox delivered+<tag>@resend.dev: Resend accepts the message
// and reports it delivered, no real mailbox is written to and nothing bounces. Test users are
// created/deleted with the admin key; the workflow's safety net removes leftovers.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (CI only, masked),
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (database checks via the Management API),
//      APP_URL (redirect target, default https://app.fitoplatform.com/),
//      EMAIL_SCOPE=auth — the quick variant: registration and password reset only (1 and 5).
// Prints only pass/fail lines and non-secret facts (addresses masked). Exit code 1 on failure.
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { createDbaClient } from '../js/supabase/client.js';
import { signUp, signIn, signOut, requestPasswordReset } from '../js/supabase/auth.js';
import { requestEmailChange } from '../js/supabase/profile.js';
import { startDirectConversation, sendTextMessage } from '../js/supabase/voice-chat.js';
import { emailLink, sessionFromEmailLink, verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.PROJECT_REF;
if (!url || !anonKey || !adminKey || !token || !ref) {
  console.error('SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY, SUPABASE_ACCESS_TOKEN and PROJECT_REF are required');
  process.exit(2);
}
const appUrl = process.env.APP_URL || 'https://app.fitoplatform.com/';
const authOnly = process.env.EMAIL_SCOPE === 'auth';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const info = (line) => console.log(`info  ${line}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const inbox = (tag) => `delivered+dba-e2e-${tag}-${runId}@resend.dev`;
const signupEmail = inbox('signup');
const trainerEmail = inbox('trainer');
const trainerNewEmail = inbox('trainer-new');
const clientEmail = inbox('client');
const recoveryEmail = inbox('recovery');
const password = () => `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const trainerPassword = password();
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };

/** @param {string} query */
async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`database query failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** @param {string} name @param {Record<string, unknown>} body @param {string} [accessToken] */
async function callFunction(name, body, accessToken) {
  const res = await fetch(`${url}/functions/v1/${name}`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, payload: await res.json().catch(() => null) };
}

const newClient = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});

/** Latest pg_net answer of the notify-unread tick (non-secret JSON: disabled/groups/sent/failed). */
async function lastTickAnswer() {
  const rows = await sql(`select r.created, r.status_code, left(r.content, 200) as content
      from net._http_response r where r.content like '%"disabled"%' order by r.created desc limit 1`);
  return rows[0] ?? null;
}

const created = { signup: null, trainer: null, client: null, recovery: null };
try {
  // 0. The letters in effect: Russian subject and body for sign-up confirmation and password reset.
  const cfgRes = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, { headers: { Authorization: `Bearer ${token}` } });
  const cfg = cfgRes.ok ? await cfgRes.json() : {};
  const ru = (v) => /[А-Яа-яЁё]/.test(String(v ?? ''));
  check('custom SMTP is on', !!cfg.smtp_host, String(cfg.smtp_host ?? 'none'));
  check('sign-up confirmation letter is Russian', ru(cfg.mailer_subjects_confirmation) && String(cfg.mailer_templates_confirmation_content ?? '').includes('Подтвердить e-mail'),
    String(cfg.mailer_subjects_confirmation ?? ''));
  check('password reset letter is Russian', ru(cfg.mailer_subjects_recovery) && String(cfg.mailer_templates_recovery_content ?? '').includes('Задать новый пароль'),
    String(cfg.mailer_subjects_recovery ?? ''));

  // 1. Registration — exactly what the app's sign-up form sends.
  const signupClient = newClient();
  try {
    const res = await signUp(signupClient, {
      email: signupEmail, password: password(), fullName: 'DBA E2E SIGNUP (safe to delete)', accountRole: 'trainer',
      redirectTo: appUrl,
    });
    created.signup = res?.user?.id ?? null;
    check('registration accepted (confirmation letter handed to SMTP)', !!created.signup);
  } catch (err) {
    check('registration accepted (confirmation letter handed to SMTP)', false, err?.message ?? String(err));
  }
  if (created.signup) {
    const [row] = await sql(`select confirmation_sent_at is not null as sent, email_confirmed_at is null as unconfirmed
        from auth.users where id = '${created.signup}'`);
    check('registration: confirmation letter sent, account waits for the link', row?.sent === true && row?.unconfirmed === true,
      JSON.stringify(row ?? null));
  }

  // 5. Password reset («Забыли пароль?») for a pre-confirmed user.
  const recMade = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ email: recoveryEmail, password: password(), email_confirm: true,
      user_metadata: { account_role: 'client', full_name: 'DBA E2E RECOVERY (safe to delete)', locale: 'ru' } }),
  });
  created.recovery = (await recMade.json())?.id ?? null;
  check('test user for the password reset created', recMade.ok && !!created.recovery);
  try {
    await requestPasswordReset(newClient(), { email: recoveryEmail, redirectTo: appUrl });
    check('password reset requested (recovery letter handed to SMTP)', true);
  } catch (err) {
    check('password reset requested (recovery letter handed to SMTP)', false, err?.message ?? String(err));
  }
  if (created.recovery) {
    const [rec] = await sql(`select recovery_sent_at is not null as sent, coalesce(recovery_token, '') <> '' as token_issued
        from auth.users where id = '${created.recovery}'`);
    check('password reset: recovery letter sent', rec?.sent === true && rec?.token_issued === true, JSON.stringify(rec ?? null));
  }
  if (authOnly) throw Object.assign(new Error('scope'), { scopeDone: true });

  // 2. E-mail change from the profile form (trainer, pre-confirmed).
  const made = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      email: trainerEmail, password: trainerPassword, email_confirm: true,
      user_metadata: { account_role: 'trainer', full_name: 'DBA E2E MAIL TRAINER (safe to delete)', locale: 'ru' },
    }),
  });
  created.trainer = (await made.json())?.id ?? null;
  // Раунд 3, этап 1: inviting needs a verified trainer.
  if (created.trainer) await verifyTestTrainer(url, adminHeaders, created.trainer);
  check('test trainer created', made.ok && !!created.trainer);
  const trainer = newClient();
  const signed = await signIn(trainer, { email: trainerEmail, password: trainerPassword });
  const trainerToken = signed?.session?.access_token;
  check('trainer signs in', !!trainerToken);

  try {
    await requestEmailChange(trainer, { email: trainerNewEmail, currentEmail: trainerEmail, redirectTo: `${appUrl}account.html?email=changed` });
    check('e-mail change requested from the profile form', true);
  } catch (err) {
    check('e-mail change requested from the profile form', false, err?.message ?? String(err));
  }
  const [change] = await sql(`select email = '${trainerEmail}' as old_address_kept, email_change = '${trainerNewEmail}' as pending_new,
        email_change_sent_at is not null as letter_sent,
        coalesce(email_change_token_new, '') <> '' as new_address_token,
        coalesce(email_change_token_current, '') = '' as no_old_address_token
      from auth.users where id = '${created.trainer}'`);
  check('e-mail change: one letter, to the NEW address only (no token for the old address)',
    change?.old_address_kept && change?.pending_new && change?.letter_sent && change?.new_address_token && change?.no_old_address_token,
    JSON.stringify(change ?? null));

  // 3. Invitation by e-mail.
  const invite = await callFunction('send-invite', { email: clientEmail }, trainerToken);
  const invitation = invite.payload || {};
  check('send-invite: invitation created', invite.status === 200, `HTTP ${invite.status}`);
  check('send-invite: invitation letter SENT (custom SMTP)', invitation.email_status === 'sent',
    `${invitation.email_status}${invitation.email_error_code ? ` (${invitation.email_error_code})` : ''}`);
  const inviteToken = /[?&]invite=([0-9a-f]{64})(?:&|$)/.exec(String(invitation.invite_url || ''))?.[1] || '';
  const accept = await callFunction('accept-invite', {
    token: inviteToken, email: clientEmail, password: password(), full_name: 'DBA E2E MAIL CLIENT (safe to delete)',
  });
  let clientSession = accept.payload?.session;
  // Round 3 (v2 invitation): without a session the link only e-mails the address; the letter's
  // link gives the session in which the invitation is accepted.
  if (accept.payload?.status === 'check_email') {
    check('v2: the link opened without a session sent the confirmation letter', accept.payload?.email_sent === true || accept.payload?.throttled === true,
      JSON.stringify({ sent: accept.payload?.email_sent, throttled: accept.payload?.throttled }));
    clientSession = await sessionFromEmailLink(url, anonKey, await emailLink(url, adminHeaders, clientEmail, invitation.invite_url));
    const done = await callFunction('accept-invite', { token: inviteToken }, clientSession.access_token);
    if (done.payload?.status !== 'accepted') clientSession = null;
  }
  if (clientSession?.access_token) {
    const { data } = await createClient(url, anonKey, { auth: { persistSession: false } }).auth.getUser(clientSession.access_token);
    created.client = data?.user?.id ?? null;
  }
  check('client accepts the invitation (active trainer–client link)', accept.status === 200 && !!created.client, `HTTP ${accept.status}`);

  // 4. Unread digest.
  info(`last digest tick before the test: ${JSON.stringify(await lastTickAnswer())}`);
  const conversationId = await startDirectConversation(trainer, created.client);
  await sendTextMessage(trainer, { conversationId, body: 'E2E: проверка дайджеста непрочитанных' });
  const [n1] = await sql(`select count(*)::int as n from public.notifications
      where user_id = '${created.client}' and conversation_id = '${conversationId}' and read_at is null`);
  check('client has an unread message notification', n1?.n === 1, JSON.stringify(n1 ?? null));

  // Candidates must be ≥ 120 s old; the tick runs every 5 minutes -> wait up to 10 minutes.
  let emailed = null;
  for (let i = 0; i < 40 && !emailed; i++) {
    await sleep(15000);
    const [row] = await sql(`select min(emailed_at) as emailed_at from public.notifications
        where user_id = '${created.client}' and conversation_id = '${conversationId}'`);
    emailed = row?.emailed_at ?? null;
  }
  check('digest: notify-unread e-mailed the client via Resend (notification marked emailed)', !!emailed, String(emailed));
  info(`digest tick answer: ${JSON.stringify(await lastTickAnswer())}`);

  if (emailed) {
    // A second message inside the same hour: the next ticks must not e-mail it.
    await sendTextMessage(trainer, { conversationId, body: 'E2E: второе сообщение в течение часа' });
    const [sent] = await sql(`select now() as at`);
    let tickAfter = false;
    for (let i = 0; i < 40 && !tickAfter; i++) {
      await sleep(15000);
      const [row] = await sql(`select count(*)::int as n from net._http_response
          where created > '${sent.at}'::timestamptz + interval '125 seconds' and content like '%"disabled"%'`);
      tickAfter = (row?.n ?? 0) > 0;
    }
    const [n2] = await sql(`select count(*) filter (where emailed_at is null)::int as not_emailed, count(*)::int as total
        from public.notifications where user_id = '${created.client}' and conversation_id = '${conversationId}'`);
    check('digest: second message in the same hour is NOT e-mailed again', tickAfter && n2?.total === 2 && n2?.not_emailed === 1,
      `tick after it: ${tickAfter}, ${JSON.stringify(n2 ?? null)}`);
  }
  await signOut(trainer);
} catch (err) {
  if (err?.scopeDone) info('EMAIL_SCOPE=auth: e-mail change, invitation and digest skipped');
  else check('unexpected error', false, err instanceof Error ? err.message : JSON.stringify(err));
} finally {
  for (const [label, id] of Object.entries(created)) {
    if (!id) continue;
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders });
    check(`test user (${label}) deleted`, del.ok);
  }
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll live e-mail checks passed');
process.exit(failed ? 1 : 0);
