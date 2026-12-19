// @ts-check
// DBA-M09 chat screen: pure HTML helpers for the messages UI (inbox rows,
// message bubbles, date separators, voice bubbles). No I/O — unit tested.
// All user text goes through esc(); ids are uuids from the backend.
import { esc } from './catalogue-cards.js';
import { avatarHtml } from './avatar.js';
import { formatDuration } from './voice-utils.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local yyyy-mm-dd key for grouping messages by day. @param {string} iso */
export function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Human day label: «Сегодня», «Вчера» or a long date.
 * @param {string} iso @param {Date} [now]
 */
export function dayLabel(iso, now = new Date()) {
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return 'Сегодня';
  if (key === dayKey(new Date(now.getTime() - DAY_MS).toISOString())) return 'Вчера';
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** «14:05» time of a message. @param {string} iso */
export function timeLabel(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Split messages (ascending by created_at) into day groups.
 * @param {any[]} messages
 * @returns {{ key: string, label: string, messages: any[] }[]}
 */
export function groupMessagesByDay(messages, now = new Date()) {
  /** @type {{ key: string, label: string, messages: any[] }[]} */
  const groups = [];
  for (const m of messages || []) {
    const key = dayKey(m.created_at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.messages.push(m);
    else groups.push({ key, label: dayLabel(m.created_at, now), messages: [m] });
  }
  return groups;
}

/** Display name of an inbox row. @param {any} row */
export function inboxTitle(row) {
  if (row.kind === 'group') return row.title || 'Группа';
  return row.otherName || 'Собеседник';
}

/**
 * One inbox row: name, preview, time and the unread badge.
 * @param {any} row  a getChatInbox() row
 */
export function inboxItemHtml(row) {
  const unread = Number(row.unreadCount || 0);
  const when = row.lastMessageAt
    ? (dayKey(row.lastMessageAt) === dayKey(new Date().toISOString())
      ? timeLabel(row.lastMessageAt)
      : new Date(row.lastMessageAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }))
    : '';
  const preview = row.lastMessagePreview
    ? esc(row.lastMessagePreview)
    : '<span class="mut">Сообщений пока нет</span>';
  // правка 6: the other party's avatar (or initials) next to the name.
  return `<a class="card chat-inbox-item" href="#/chat/${esc(row.conversationId)}" style="display:flex;gap:12px;align-items:center;text-decoration:none;color:inherit">
    ${avatarHtml({ name: inboxTitle(row), url: row.kind === 'group' ? '' : row.otherAvatarUrl, size: 44 })}
    <div style="flex:1;min-width:0">
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline">
      <b>${esc(inboxTitle(row))}</b>
      <span class="mut" style="white-space:nowrap">${esc(when)}</span>
    </div>
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-top:4px">
      <span class="${unread ? '' : 'mut'}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${preview}</span>
      ${unread ? `<span class="chat-badge">${unread}</span>` : ''}
    </div>
    ${row.muted ? '<div class="mut" style="margin-top:2px">Без звука</div>' : ''}
    </div>
  </a>`;
}

/**
 * A voice-message bubble body: play button, duration and a progress bar
 * the player in index.html drives via data attributes.
 * @param {any} m
 */
export function voiceBubbleHtml(m) {
  const bars = Array.isArray(m.voice_waveform) && m.voice_waveform.length
    ? `<span class="chat-wave">${m.voice_waveform.map((/** @type {number} */ v) => `<i style="height:${Math.max(12, Math.min(100, Number(v) || 0))}%"></i>`).join('')}</span>`
    : '';
  return `<span class="chat-voice">
    <button type="button" class="chat-play" data-voice-play="${esc(m.id)}" aria-label="Слушать голосовое сообщение">▶</button>
    <span class="chat-voice-main">${bars}<span class="chat-voice-progress" data-voice-progress="${esc(m.id)}"></span></span>
    <span class="chat-voice-time" data-voice-time="${esc(m.id)}">${esc(formatDuration(Number(m.voice_duration_ms || 0)))}</span>
  </span>
  ${m.body ? `<div style="margin-top:4px">${esc(m.body)}</div>` : ''}`;
}

/**
 * One message bubble. `mine` aligns right; `read` adds the «Прочитано»
 * mark under own messages in a direct thread.
 * @param {any} m @param {{ mine: boolean, read?: boolean }} opts
 */
export function messageBubbleHtml(m, { mine, read = false }) {
  if (m.deleted_at) {
    return `<div class="chat-row ${mine ? 'mine' : ''}"><div class="chat-bubble deleted"><i>Сообщение удалено</i>
      <span class="chat-time">${esc(timeLabel(m.created_at))}</span></div></div>`;
  }
  const body = m.kind === 'voice' ? voiceBubbleHtml(m) : m.workout_session_id ? workoutCardHtml(m, mine)
    : m.progress_photo_id ? photoCardHtml(m, mine) : esc(m.body || '');
  return `<div class="chat-row ${mine ? 'mine' : ''}"><div class="chat-bubble ${mine ? 'mine' : ''}">
    ${body}
    <span class="chat-time">${esc(timeLabel(m.created_at))}${mine && read ? ' · Прочитано' : ''}</span>
  </div></div>`;
}

/**
 * «Показать тренеру» (DBA-M09, правка 2): a shared workout is a card with a link.
 * Only the client can share (the database checks it), so the sender is the client:
 * their own copy opens #/client/sessions/<id>, the trainer's — the read-only
 * workout in the client's card #/trainees/<client>/sessions/<id>.
 * @param {any} m @param {boolean} mine
 */
export function workoutShareHref(m, mine) {
  const sid = encodeURIComponent(String(m.workout_session_id));
  return mine ? `#/client/sessions/${sid}` : `#/trainees/${encodeURIComponent(String(m.sender_id || ''))}/sessions/${sid}`;
}

/** @param {any} m @param {boolean} mine */
function workoutCardHtml(m, mine) {
  return `<a class="chat-workout-card" data-shared-workout="${esc(m.workout_session_id)}" href="${esc(workoutShareHref(m, mine))}">
      <span class="chat-workout-kicker">${mine ? 'Вы показали тренеру' : 'Клиент показал тренировку'}</span>
      <b>${esc(m.body || 'Тренировка')}</b>
      <span class="chat-workout-open">Открыть тренировку →</span>
    </a>`;
}

/**
 * «Обсудить в чате» (раунд 2, правка 7): a progress photo discussed by the client or
 * the trainer — a card with a link to the photo (#/photos/<id> opens it for both;
 * the database decides who may see it). @param {any} m @param {boolean} mine
 */
function photoCardHtml(m, mine) {
  return `<a class="chat-workout-card chat-photo-card" data-shared-photo="${esc(m.progress_photo_id)}" href="#/photos/${esc(encodeURIComponent(String(m.progress_photo_id)))}">
      <span class="chat-workout-kicker">${mine ? 'Вы предложили обсудить фото' : 'Обсудим фото прогресса'}</span>
      <b>${esc(m.body || 'Фото прогресса')}</b>
      <span class="chat-workout-open">Открыть фото →</span>
    </a>`;
}

/** A day separator line. @param {string} label */
export function daySeparatorHtml(label) {
  return `<div class="chat-day"><span>${esc(label)}</span></div>`;
}
