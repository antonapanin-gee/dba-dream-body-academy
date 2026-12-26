// @ts-check
// DBA-M09 chat + DBA-M10 voice messages. All functions take the supabase
// client first. Access control is enforced by RLS + storage policies; nothing
// here relies on a privileged key.
import { unwrap } from './client.js';
import { VOICE_BUCKET } from './config.js';
import { buildVoicePath, validateVoiceRecording } from './voice-utils.js';

// Every column (RLS limits the rows): new optional links — workout_session_id (правка 2),
// progress_photo_id (раунд 2, правка 7) — come along without breaking a database that
// does not have them yet.
const MESSAGE_COLUMNS = '*';

/** @param {any} sb */
async function currentUserId(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

/** Open (or reuse) the 1:1 thread with another user. @param {any} sb @param {string} otherUserId */
export async function startDirectConversation(sb, otherUserId) {
  return unwrap(await sb.rpc('start_direct_conversation', { p_other_user_id: otherUserId }));
}

/** @param {any} sb @param {{ title: string, memberIds: string[], clubId?: string | null }} p */
export async function createGroupConversation(sb, { title, memberIds, clubId = null }) {
  return unwrap(await sb.rpc('create_group_conversation', { p_title: title, p_member_ids: memberIds, p_club_id: clubId }));
}

/** Conversations with participants and unread counters, newest first. @param {any} sb */
export async function listConversations(sb) {
  const [convs, unread] = await Promise.all([
    sb.from('conversations')
      .select('id, kind, title, club_id, last_message_at, conversation_participants(user_id, last_read_at, profiles(id, full_name, avatar_url))')
      .order('last_message_at', { ascending: false, nullsFirst: false }),
    sb.rpc('get_unread_counts'),
  ]);
  const counts = new Map((unwrap(unread) || []).map((/** @type {any} */ r) => [r.conversation_id, r]));
  return (unwrap(convs) || []).map((/** @type {any} */ c) => ({
    ...c,
    unread_count: Number(counts.get(c.id)?.unread_count ?? 0),
    unread_voice_count: Number(counts.get(c.id)?.unread_voice_count ?? 0),
  }));
}

/**
 * Page through messages (newest first). Pass `before` (ISO timestamp) for older pages.
 * @param {any} sb @param {string} conversationId @param {{ limit?: number, before?: string }} [opts]
 */
export async function listMessages(sb, conversationId, { limit = 50, before } = {}) {
  let q = sb.from('messages').select(MESSAGE_COLUMNS)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(1, limit), 200));
  if (before) q = q.lt('created_at', before);
  return unwrap(await q);
}

function reviewTarget(review) {
  if (!review) return {};
  if (review.kind === 'workout') return {review_workout_id:review.id};
  if (review.kind === 'checkin') return {review_checkin_id:review.id};
  throw new Error('Выберите тренировку или чек-ин.');
}

/** @typedef {{id:string,actor:string,retry:boolean,active?:()=>boolean}} Recovery */

// A lost response is not proof that the insert failed. Reuse the existing
// messages primary key and never overwrite a private audio object.
function checkActor(recovery, senderId) {
  if (recovery.actor !== senderId || recovery.active?.() === false)
    throw new Error('Сеанс изменился.');
}

async function previousMessage(sb, recovery, conversationId, review, kind) {
  const row = unwrap(await sb.from('messages').select(MESSAGE_COLUMNS)
    .eq('id', recovery.id).eq('conversation_id', conversationId)
    .eq('sender_id', recovery.actor).maybeSingle());
  if (row && (row.sender_id !== recovery.actor || row.conversation_id !== conversationId ||
      row.kind !== kind || row.deleted_at ||
      (row.review_checkin_id ?? null) !== (review?.kind === 'checkin' ? review.id : null) ||
      (row.review_workout_id ?? null) !== (review?.kind === 'workout' ? review.id : null)))
    throw new Error('Не удалось подтвердить отправку.');
  return row;
}

/** @param {any} sb @param {{ conversationId: string, body: string, replyToId?: string, review?: {kind:string,id:string}, recovery?: Recovery }} p */
export async function sendTextMessage(sb, { conversationId, body, replyToId, review, recovery }) {
  const text = String(body ?? '').trim();
  if (!text) throw new Error('Message is empty');
  if (recovery) {
    checkActor(recovery, await currentUserId(sb));
    if (recovery.retry) {
      const sent = await previousMessage(sb, recovery, conversationId, review, 'text');
      if (sent) return sent;
      checkActor(recovery, recovery.actor);
    }
  }
  const res = await sb.from('messages')
    .insert({ ...(recovery ? {id:recovery.id} : {}), ...reviewTarget(review), conversation_id: conversationId, kind: 'text', body: text, reply_to_id: replyToId ?? null })
    .select(MESSAGE_COLUMNS).single();
  if (recovery && res.error?.code === '23505') {
    const sent = await previousMessage(sb, recovery, conversationId, review, 'text');
    if (sent) return sent;
  }
  return unwrap(res);
}

/**
 * Upload a recording to the private bucket, then create the voice message.
 * A retry keeps the same object when delivery is uncertain.
 * @param {any} sb
 * @param {{ conversationId: string, blob: Blob | { size: number, type?: string }, durationMs: number, mimeType?: string,
 *           waveform?: number[], requestTranscript?: boolean, caption?: string, replyToId?: string, review?: {kind:string,id:string}, recovery?: Recovery }} p
 */
export async function sendVoiceMessage(sb, { conversationId, blob, durationMs, mimeType, waveform, requestTranscript = false, caption, replyToId, review, recovery }) {
  const target = reviewTarget(review);
  const meta = validateVoiceRecording(blob, { durationMs, mimeType });
  const senderId = await currentUserId(sb);
  if (recovery) {
    checkActor(recovery, senderId);
    if (recovery.retry) {
      const sent = await previousMessage(sb, recovery, conversationId, review, 'voice');
      if (sent) return sent;
      checkActor(recovery, senderId);
    }
  }
  const path = buildVoicePath({ conversationId, senderId, mimeType: meta.mimeType, id: recovery?.id });

  const storage = sb.storage.from(VOICE_BUCKET);
  const { error: upErr } = await storage.upload(path, blob, {
    contentType: meta.mimeType,
    cacheControl: '3600',
    upsert: false,
  });
  const duplicate = recovery?.retry && (upErr?.error === 'Duplicate' || upErr?.code === 'Duplicate' ||
    String(upErr?.statusCode) === '409');
  if (upErr && !duplicate) throw new Error(`Voice upload failed: ${upErr.message}`);

  if (recovery) checkActor(recovery, senderId);
  const res = await sb.from('messages').insert({
    ...(recovery ? {id:recovery.id} : {}),
    conversation_id: conversationId,
    ...target,
    kind: 'voice',
    body: caption?.trim() || null,
    reply_to_id: replyToId ?? null,
    voice_storage_path: path,
    voice_duration_ms: meta.durationMs,
    voice_mime_type: meta.mimeType,
    voice_size_bytes: meta.sizeBytes,
    voice_waveform: Array.isArray(waveform) && waveform.length ? waveform.slice(0, 256).map((v) => Math.round(v)) : null,
    transcript_status: requestTranscript ? 'pending' : 'none',
  }).select(MESSAGE_COLUMNS).single();

  if (res.error) {
    if (recovery && res.error.code === '23505') {
      const sent = await previousMessage(sb, recovery, conversationId, review, 'voice');
      if (sent) return sent;
    }
    // Only remove a fresh upload after a definitive database rejection.
    if (!recovery || (!duplicate && /^(42501|23514|23503)$/.test(res.error.code)))
      await storage.remove([path]).catch(() => {});
    throw new Error(`Voice message failed: ${res.error.message}`);
  }
  return res.data;
}

/**
 * Short-lived signed URL to play a voice message (bucket is private).
 * @param {any} sb @param {{ voice_storage_path: string | null }} message @param {number} [expiresInSeconds]
 */
export async function getVoicePlaybackUrl(sb, message, expiresInSeconds = 300) {
  if (!message?.voice_storage_path) throw new Error('Not a voice message');
  const data = unwrap(await sb.storage.from(VOICE_BUCKET).createSignedUrl(message.voice_storage_path, expiresInSeconds));
  return data.signedUrl;
}

/** Download the audio as a Blob (alternative to signed URLs). @param {any} sb @param {{ voice_storage_path: string | null }} message */
export async function downloadVoice(sb, message) {
  if (!message?.voice_storage_path) throw new Error('Not a voice message');
  return unwrap(await sb.storage.from(VOICE_BUCKET).download(message.voice_storage_path));
}

/** @param {any} sb @param {string} conversationId @param {string} [upTo] ISO timestamp */
export async function markConversationRead(sb, conversationId, upTo) {
  return unwrap(await sb.rpc('mark_conversation_read', { p_conversation_id: conversationId, p_up_to: upTo ?? null }));
}

/** @param {any} sb */
export async function getUnreadCounts(sb) {
  return unwrap(await sb.rpc('get_unread_counts'));
}

/**
 * Inbox rows for the messages screen (DBA-M09, step B): the caller's
 * accessible conversations with the other party, a preview and unread
 * counters, newest first. Conversations whose relationship ended are
 * filtered out by the RPC's RLS.
 * @param {any} sb
 */
export async function getChatInbox(sb) {
  const rows = unwrap(await sb.rpc('get_chat_inbox')) || [];
  return rows.map((/** @type {any} */ r) => ({
    conversationId: r.conversation_id,
    kind: r.kind,
    title: r.title,
    clubId: r.club_id,
    otherUserId: r.other_user_id,
    otherName: r.other_name,
    otherAvatarUrl: r.other_avatar_url || '',
    lastMessageAt: r.last_message_at,
    lastMessageKind: r.last_message_kind,
    lastMessagePreview: r.last_message_preview,
    unreadCount: Number(r.unread_count ?? 0),
    unreadVoiceCount: Number(r.unread_voice_count ?? 0),
    muted: !!r.muted,
  }));
}

/** Soft-delete own message and remove its audio object. @param {any} sb @param {{ id: string, voice_storage_path?: string | null }} message */
export async function deleteMessage(sb, message) {
  unwrap(await sb.rpc('delete_message', { p_message_id: message.id }));
  if (message.voice_storage_path) {
    await sb.storage.from(VOICE_BUCKET).remove([message.voice_storage_path]);
  }
}

/**
 * Realtime: new messages in a conversation (RLS-filtered by Supabase Realtime).
 * @param {any} sb @param {string} conversationId @param {(msg: any) => void} onMessage
 * @returns {() => void} unsubscribe
 */
export function subscribeToConversation(sb, conversationId, onMessage) {
  const channel = sb.channel(`messages:${conversationId}`)
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
      (/** @type {any} */ payload) => onMessage(payload.new))
    .subscribe();
  return () => { sb.removeChannel(channel); };
}
