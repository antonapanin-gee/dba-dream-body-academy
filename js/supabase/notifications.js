// @ts-check
// DBA-M12 in-app notifications: the rows the message trigger creates
// (migration 20261217090000). RLS keeps every user to their own rows.
// Used by the global badge/toasts in index.html (step B).
import { unwrap } from './client.js';

const NOTIFICATION_COLUMNS = 'id, user_id, kind, conversation_id, message_id, workout_session_id, created_at, read_at, emailed_at';

/**
 * The caller's notifications, newest first.
 * @param {any} sb @param {{ limit?: number, unreadOnly?: boolean }} [opts]
 */
export async function listNotifications(sb, { limit = 30, unreadOnly = false } = {}) {
  let q = sb.from('notifications').select(NOTIFICATION_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(1, limit), 100));
  if (unreadOnly) q = q.is('read_at', null);
  return unwrap(await q) || [];
}

/** How many of the caller's notifications are still unread. @param {any} sb */
export async function unreadNotificationCount(sb) {
  const { count, error } = await sb.from('notifications')
    .select('id', { count: 'exact', head: true })
    .is('read_at', null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Mark one of the caller's notifications read. @param {any} sb @param {string} id */
export async function markNotificationRead(sb, id) {
  return unwrap(await sb.from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id).is('read_at', null)
    .select(NOTIFICATION_COLUMNS).maybeSingle());
}

/**
 * Who sent the message behind a notification (for the toast text).
 * Returns { senderName, kind } or null when the message is not readable
 * (e.g. the relationship ended before the toast was built).
 * @param {any} sb @param {{ message_id?: string | null }} notification
 */
export async function getNotificationSender(sb, notification) {
  if (!notification?.message_id) return null;
  const msg = unwrap(await sb.from('messages')
    .select('sender_id, kind')
    .eq('id', notification.message_id)
    .maybeSingle());
  if (!msg) return null;
  const profile = unwrap(await sb.from('profiles')
    .select('full_name')
    .eq('id', msg.sender_id)
    .maybeSingle());
  return { senderName: profile?.full_name || null, kind: msg.kind };
}

/**
 * DBA-M12 (правка 3): the toast text for «клиент выполнил тренировку» —
 * the client's name and the workout title. The trainer reads both under RLS.
 * Returns null when the workout is no longer readable.
 * @param {any} sb @param {{ kind?: string, workout_session_id?: string | null }} notification
 * @returns {Promise<{ clientName: string | null, title: string, sessionId: string, clientId: string } | null>}
 */
export async function getWorkoutNotification(sb, notification) {
  if (notification?.kind !== 'workout_completed' || !notification.workout_session_id) return null;
  const s = unwrap(await sb.from('workout_sessions')
    .select('id, title, client_id')
    .eq('id', notification.workout_session_id)
    .maybeSingle());
  if (!s) return null;
  const profile = unwrap(await sb.from('profiles')
    .select('full_name')
    .eq('id', s.client_id)
    .maybeSingle());
  return { clientName: profile?.full_name || null, title: String(s.title || ''), sessionId: s.id, clientId: s.client_id };
}

/** Toast text for a workout notification. @param {{ clientName: string | null, title: string } | null} w */
export function workoutNotificationText(w) {
  if (!w) return 'Клиент выполнил тренировку';
  return `${w.clientName ? 'Клиент ' + w.clientName : 'Клиент'} выполнил тренировку «${w.title}»`;
}

/**
 * Realtime: the caller's new notifications (the table joined the
 * supabase_realtime publication in migration 20261217092000; RLS filters
 * the stream to the caller's own rows).
 * @param {any} sb @param {(notification: any) => void} onInsert
 * @returns {() => void} unsubscribe
 */
export function subscribeToNotifications(sb, onInsert) {
  const channel = sb.channel('notifications:mine')
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications' },
      (/** @type {any} */ payload) => onInsert(payload.new))
    .subscribe();
  return () => { sb.removeChannel(channel); };
}
