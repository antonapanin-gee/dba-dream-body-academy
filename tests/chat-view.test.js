// Unit tests for the pure chat view helpers (DBA-M09, step B).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayKey, dayLabel, timeLabel, groupMessagesByDay, inboxTitle, inboxItemHtml,
  messageBubbleHtml, daySeparatorHtml,
} from '../js/supabase/chat-view.js';

const NOW = new Date('2026-12-17T15:00:00');

test('dayKey/timeLabel format local parts', () => {
  assert.equal(dayKey('2026-12-17T03:04:05'), '2026-12-17');
  assert.equal(timeLabel('2026-12-17T03:04:05'), '03:04');
});

test('dayLabel: today, yesterday, older', () => {
  assert.equal(dayLabel('2026-12-17T09:00:00', NOW), 'Сегодня');
  assert.equal(dayLabel('2026-12-16T23:00:00', NOW), 'Вчера');
  assert.match(dayLabel('2026-12-01T10:00:00', NOW), /1 декабря/);
});

test('groupMessagesByDay groups consecutive days in order', () => {
  const msgs = [
    { id: '1', created_at: '2026-12-16T10:00:00' },
    { id: '2', created_at: '2026-12-16T11:00:00' },
    { id: '3', created_at: '2026-12-17T09:00:00' },
  ];
  const groups = groupMessagesByDay(msgs, NOW);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, 'Вчера');
  assert.deepEqual(groups[0].messages.map((m) => m.id), ['1', '2']);
  assert.equal(groups[1].label, 'Сегодня');
  assert.deepEqual(groupMessagesByDay([], NOW), []);
});

test('inboxTitle: group title, direct name, fallback', () => {
  assert.equal(inboxTitle({ kind: 'group', title: 'Чат клуба' }), 'Чат клуба');
  assert.equal(inboxTitle({ kind: 'group', title: null }), 'Группа');
  assert.equal(inboxTitle({ kind: 'direct', otherName: 'Данил' }), 'Данил');
  assert.equal(inboxTitle({ kind: 'direct', otherName: null }), 'Собеседник');
});

test('inboxItemHtml: badge only with unread, preview escaped', () => {
  const html = inboxItemHtml({
    conversationId: 'c1', kind: 'direct', otherName: 'Анна <b>',
    lastMessageAt: '2026-12-17T14:00:00', lastMessagePreview: 'Привет <script>',
    unreadCount: 3, unreadVoiceCount: 0, muted: false,
  });
  assert.match(html, /Анна &lt;b&gt;/);
  assert.match(html, /Привет &lt;script&gt;/);
  assert.match(html, /chat-badge">3</);
  assert.match(html, /#\/chat\/c1/);
  const quiet = inboxItemHtml({
    conversationId: 'c2', kind: 'direct', otherName: 'Борис',
    lastMessageAt: null, lastMessagePreview: null, unreadCount: 0, muted: true,
  });
  assert.doesNotMatch(quiet, /chat-badge/);
  assert.match(quiet, /Сообщений пока нет/);
  assert.match(quiet, /Без звука/);
});

test('messageBubbleHtml: text escaped, mine/read marks, deleted', () => {
  const mine = messageBubbleHtml(
    { id: 'm1', kind: 'text', body: 'Сделал <b>всё</b>', created_at: '2026-12-17T10:11:00', deleted_at: null },
    { mine: true, read: true });
  assert.match(mine, /chat-row mine/);
  assert.match(mine, /Сделал &lt;b&gt;всё&lt;\/b&gt;/);
  assert.match(mine, /10:11 · Прочитано/);
  const theirs = messageBubbleHtml(
    { id: 'm2', kind: 'text', body: 'Ок', created_at: '2026-12-17T10:12:00', deleted_at: null },
    { mine: false, read: true });
  assert.doesNotMatch(theirs, /Прочитано/);
  const deleted = messageBubbleHtml(
    { id: 'm3', kind: 'text', body: 'x', created_at: '2026-12-17T10:13:00', deleted_at: '2026-12-17T10:14:00' },
    { mine: false });
  assert.match(deleted, /Сообщение удалено/);
});

test('messageBubbleHtml: voice bubble has play button and duration', () => {
  const html = messageBubbleHtml(
    { id: 'v1', kind: 'voice', body: null, created_at: '2026-12-17T10:15:00', deleted_at: null,
      voice_duration_ms: 65000, voice_waveform: [10, 90, 40] },
    { mine: false });
  assert.match(html, /data-voice-play="v1"/);
  assert.match(html, /1:05/);
  assert.match(html, /chat-wave/);
});

test('daySeparatorHtml escapes the label', () => {
  assert.match(daySeparatorHtml('Сегодня'), /Сегодня/);
  assert.match(daySeparatorHtml('<b>'), /&lt;b&gt;/);
});
