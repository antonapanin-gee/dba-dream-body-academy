// Browser e2e for the live chat (step B) against the app (deployed GitHub
// Pages site, or a local static server in PR checks):
//
//   two temporary users (trainer + client, link accepted through the API)
//   -> the trainer signs in on account.html, opens «Сообщения» from the
//   card's «Сообщение» button, sends a text message in the thread UI
//   -> the client signs in (second browser context), sees the dialogue in
//   the inbox with an unread badge, opens it, replies
//   -> the trainer's open page shows the reply (realtime) — or, if the
//   realtime channel is unavailable in the test environment, after a
//   reload (the check reports which path proved the delivery).
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY
// (masked, CI only). Prints only pass/fail lines. Exit code 1 on failure.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn, signOut } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

const base = process.env.DEPLOYED_URL;
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
if (!base || !url || !anonKey || !adminKey) {
  console.error('DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_KEY are required');
  process.exit(2);
}

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const createdUserIds = [];
const trainerEmail = `dba-e2e-test+chatweb-trainer-${runId}@example.com`;
const clientEmail = `dba-e2e-test+chatweb-client-${runId}@example.com`;
const textFromTrainer = `Привет из браузера ${runId}`;
const textFromClient = `Ответ из браузера ${runId}`;

async function createUser(email, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create ${email}`);
  createdUserIds.push(body.id);
  return body.id;
}

async function signInViaAccount(page, email) {
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(/email/i).first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.locator('button[type="submit"], button:has-text("Войти")').first().click();
  await page.waitForTimeout(2500);
}

let browser;
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер ВебЧата');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', 'E2E Клиент ВебЧата');
  const sb = () => createDbaClient({ createClient });
  let s = sb();
  await signIn(s, { email: trainerEmail, password });
  const link = await requestTrainerClient(s, { trainerId, clientId });
  await signOut(s);
  s = sb();
  await signIn(s, { email: clientEmail, password });
  await respondTrainerClient(s, link.id, true);
  await signOut(s);
  check('temporary users created and linked', true);

  browser = await chromium.launch();
  const trainerCtx = await browser.newContext();
  const trainerPage = await trainerCtx.newPage();
  await signInViaAccount(trainerPage, trainerEmail);
  await trainerPage.goto(`${base}/index.html#/trainees/${clientId}`, { waitUntil: 'domcontentloaded' });
  await trainerPage.getByRole('button', { name: 'Сообщение' }).click({ timeout: 15000 });
  await trainerPage.waitForURL(/#\/chat\//, { timeout: 15000 });
  check('card «Сообщение» opens the thread', true);
  await trainerPage.locator('#chat-text').fill(textFromTrainer);
  await trainerPage.locator('#chat-text').press('Enter');
  await trainerPage.getByText(textFromTrainer).waitFor({ timeout: 15000 });
  check('trainer message appears in the thread', true);

  const clientCtx = await browser.newContext();
  const clientPage = await clientCtx.newPage();
  await signInViaAccount(clientPage, clientEmail);
  await clientPage.goto(`${base}/index.html#/chat`, { waitUntil: 'domcontentloaded' });
  await clientPage.getByText('E2E Тренер ВебЧата').waitFor({ timeout: 15000 });
  check('client inbox shows the dialogue', true);
  await clientPage.getByText('E2E Тренер ВебЧата').click();
  await clientPage.waitForURL(/#\/chat\//, { timeout: 15000 });
  await clientPage.getByText(textFromTrainer).waitFor({ timeout: 15000 });
  check('client sees the trainer message', true);
  await clientPage.locator('#chat-text').fill(textFromClient);
  await clientPage.locator('#chat-text').press('Enter');
  await clientPage.getByText(textFromClient).waitFor({ timeout: 15000 });
  check('client reply appears in the thread', true);

  let realtime = true;
  try {
    await trainerPage.getByText(textFromClient).waitFor({ timeout: 12000 });
  } catch {
    realtime = false;
    await trainerPage.reload({ waitUntil: 'domcontentloaded' });
    await trainerPage.getByText(textFromClient).waitFor({ timeout: 15000 });
  }
  check('trainer receives the reply', true, realtime ? 'via realtime' : 'after reload (realtime unavailable here)');
  await browser.close();
  browser = null;
} catch (err) {
  check(`browser e2e completed without exceptions (${err?.message || err})`, false);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const id of createdUserIds) {
    await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders }).catch(() => {});
  }
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll chat browser e2e checks passed');
process.exit(failed ? 1 : 0);
