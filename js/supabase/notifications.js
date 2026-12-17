// @ts-check
// DBA-M12 in-app notifications: the rows the message trigger creates
// (migration 20261217090000). RLS keeps every user to their own rows.
// Used by the global badge/toasts in index.html (step B).
import { unwrap } from './client.js';

const NOTIFICATION_COLUMNS = 'id, user_id, kind, conversation_id, message_id, created_at, read_at, emailed_at';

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
