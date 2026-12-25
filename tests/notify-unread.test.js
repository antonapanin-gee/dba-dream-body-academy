import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigestEmail, messageWord } from '../supabase/functions/_shared/digest-mail.js';

const CONV = 'a0000000-0000-0000-0000-000000000123';

test('messageWord: russian plural forms', () => {
  assert.equal(messageWord(1), 'сообщение');
  assert.equal(messageWord(2), 'сообщения');
  assert.equal(messageWord(4), 'сообщения');
  assert.equal(messageWord(5), 'сообщений');
  assert.equal(messageWord(11), 'сообщений');
  assert.equal(messageWord(21), 'сообщение');
  assert.equal(messageWord(25), 'сообщений');
});

test('buildDigestEmail: count + conversation link only', () => {
  const mail = buildDigestEmail({ unreadCount: 3, conversationId: CONV });
  assert.match(mail.subject, /3 сообщения/);
  assert.ok(mail.text.includes(`https://app.fitoplatform.com/#/chat/${CONV}`));
  assert.ok(mail.html.includes(`href="https://app.fitoplatform.com/#/chat/${CONV}"`));
});

test('buildDigestEmail: honours a custom app url and clamps the count', () => {
  const mail = buildDigestEmail({ unreadCount: 0, conversationId: CONV, appUrl: 'https://example.com/app/' });
  assert.match(mail.subject, /1 сообщение/);
  assert.ok(mail.text.includes(`https://example.com/app/#/chat/${CONV}`));
});

test('buildDigestEmail: refuses a non-uuid conversation id', () => {
  assert.throws(() => buildDigestEmail({ unreadCount: 1, conversationId: 'x"; DROP' }), /uuid/);
});
