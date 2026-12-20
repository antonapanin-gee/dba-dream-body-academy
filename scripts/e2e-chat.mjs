// End-to-end live-chat test against the hosted Supabase project (step B):
//
//   trainer + client (temporary users) -> link accepted -> direct
//   conversation -> text both ways + a voice message -> the inbox shows
//   previews and unread counters -> notifications exist for the other
//   side -> mark read clears counters AND the notifications -> the link
//   ends -> BOTH sides lose the conversation, the history, the inbox row
//   and the voice file.
//
// Uses the app's own modules with the PUBLIC key for everything a browser
// does; the admin key only creates the pre-confirmed test users and
// deletes them afterwards. Test addresses are dba-e2e-test+...@example.com.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (CI only, masked).
// Prints only pass/fail lines. Exit code 1 on failure.
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn, signOut } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient, endTrainerClient, listMyClients } from '../js/supabase/accounts.js';
import {
  startDirectConversation, sendTextMessage, sendVoiceMessage, listMessages,
  getChatInbox, markConversationRead, getVoicePlaybackUrl,
} from '../js/supabase/voice-chat.js';
import { listNotifications } from '../js/supabase/notifications.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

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

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const createdUserIds = [];
const trainerEmail = `dba-e2e-test+chat-trainer-${runId}@example.com`;
const clientEmail = `dba-e2e-test+chat-client-${runId}@example.com`;

async function createUser(email, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create ${email}: ${JSON.stringify(body).slice(0, 200)}`);
  createdUserIds.push(body.id);
  return body.id;
}

async function deleteUser(id) {
  await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders }).catch(() => {});
}

const sb = () => createDbaClient({ createClient });

try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Чата');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', 'E2E Клиент Чата');
  check('temporary users created', true);

  // Link: trainer requests, client accepts.
  let s = sb();
  await signIn(s, { email: trainerEmail, password });
  const link = await requestTrainerClient(s, { trainerId, clientId });
  await signOut(s);
  s = sb();
  await signIn(s, { email: clientEmail, password });
  await respondTrainerClient(s, link.id, true);
  await signOut(s);

  // Trainer opens the conversation and writes a text + a voice message.
  s = sb();
  await signIn(s, { email: trainerEmail, password });
  const convId = await startDirectConversation(s, clientId);
  check('direct conversation opened', !!convId);
  await sendTextMessage(s, { conversationId: convId, body: 'Привет! Как тренировка?' });
  const voiceBlob = new Blob([new Uint8Array(2048)], { type: 'audio/mp4' });
  const voice = await sendVoiceMessage(s, {
    conversationId: convId, blob: voiceBlob, durationMs: 4200, mimeType: 'audio/mp4', waveform: [10, 50, 90, 30],
  });
  check('voice message sent', !!voice?.id);
  await signOut(s);

  // Client: inbox counters, history, notification, playback URL.
  s = sb();
  await signIn(s, { email: clientEmail, password });
  let inbox = await getChatInbox(s);
  const row = inbox.find((r) => r.conversationId === convId);
  check('client inbox has the conversation', !!row);
  check('client inbox: 2 unread, 1 voice', row?.unreadCount === 2 && row?.unreadVoiceCount === 1,
    `got ${row?.unreadCount}/${row?.unreadVoiceCount}`);
  check('client inbox preview is the voice message', row?.lastMessagePreview === 'Голосовое сообщение');
  check('client inbox shows the trainer name', row?.otherName === 'E2E Тренер Чата', String(row?.otherName));
  const history = await listMessages(s, convId);
  check('client reads the history (2 messages)', history.length === 2, `got ${history.length}`);
  const notes = await listNotifications(s, { unreadOnly: true });
  check('client has unread notifications', notes.length >= 2, `got ${notes.length}`);
  const voiceRow = history.find((m) => m.kind === 'voice');
  const playback = await getVoicePlaybackUrl(s, voiceRow);
  check('voice playback URL issued', typeof playback === 'string' && playback.includes('token='));

  // Client replies; read state clears counters and notifications.
  await sendTextMessage(s, { conversationId: convId, body: 'Всё отлично, спасибо!' });
  await markConversationRead(s, convId);
  inbox = await getChatInbox(s);
  check('after read: client unread is 0', inbox.find((r) => r.conversationId === convId)?.unreadCount === 0);
  const notesAfter = await listNotifications(s, { unreadOnly: true });
  check('after read: client notifications are read too', notesAfter.length === 0, `got ${notesAfter.length}`);
  await signOut(s);

  // Trainer sees the reply as unread.
  s = sb();
  await signIn(s, { email: trainerEmail, password });
  inbox = await getChatInbox(s);
  const tRow = inbox.find((r) => r.conversationId === convId);
  check('trainer inbox: reply preview + 1 unread',
    tRow?.lastMessagePreview === 'Всё отлично, спасибо!' && tRow?.unreadCount === 1,
    `got ${tRow?.lastMessagePreview} / ${tRow?.unreadCount}`);

  // The link ends: both sides lose everything.
  const myClients = await listMyClients(s);
  const activeLink = (myClients || []).find((l) => (l.client?.id || l.client_id) === clientId);
  await endTrainerClient(s, activeLink.id);
  inbox = await getChatInbox(s);
  check('trainer inbox drops the closed conversation', !inbox.some((r) => r.conversationId === convId));
  const tHistory = await listMessages(s, convId).catch(() => []);
  check('trainer history is empty after the link ended', (tHistory || []).length === 0);
  await signOut(s);

  s = sb();
  await signIn(s, { email: clientEmail, password });
  inbox = await getChatInbox(s);
  check('client inbox is empty after the link ended', inbox.length === 0);
  const cHistory = await listMessages(s, convId).catch(() => []);
  check('client history is empty after the link ended', (cHistory || []).length === 0);
  const gone = await getVoicePlaybackUrl(s, voiceRow).catch(() => null);
  check('voice file is not playable after the link ended', !gone);
  await signOut(s);
} catch (err) {
  check(`e2e run completed without exceptions (${err?.message || err})`, false);
} finally {
  for (const id of createdUserIds) await deleteUser(id);
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll chat e2e checks passed');
process.exit(failed ? 1 : 0);
