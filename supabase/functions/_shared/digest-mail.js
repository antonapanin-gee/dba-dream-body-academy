// DBA-M12 unread-digest e-mail builder (pure; unit-tested from Node).
//
// The digest NEVER carries message text or audio — only how many messages
// are unread and a link to the conversation. That is a product rule from
// the approved plan, so this builder accepts a count and an id, nothing
// else: content cannot leak into the e-mail by accident.

/** Russian plural form for «сообщение»: 1 сообщение, 2 сообщения, 5 сообщений. */
export function messageWord(count) {
  const n = Math.abs(Math.trunc(count)) % 100;
  const d = n % 10;
  if (n > 10 && n < 20) return 'сообщений';
  if (d > 1 && d < 5) return 'сообщения';
  if (d === 1) return 'сообщение';
  return 'сообщений';
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {{ unreadCount: number, conversationId: string, appUrl?: string }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildDigestEmail({ unreadCount, conversationId, appUrl = 'https://app.fitoplatform.com' }) {
  const count = Math.max(1, Math.trunc(unreadCount) || 1);
  if (!UUID_RE.test(conversationId)) throw new Error('conversationId must be a uuid');
  const base = String(appUrl).replace(/\/+$/, '');
  const link = `${base}/#/chat/${conversationId}`;
  const word = messageWord(count);
  const subject = `DBA: у вас ${count} ${word} без ответа`;
  const text = [
    `У вас ${count} непрочитанных ${word} в Dream Body Academy.`,
    '',
    `Открыть диалог: ${link}`,
    '',
    'Письмо приходит не чаще одного раза в час на диалог. Отключить можно в настройках профиля (уведомления по e-mail).',
  ].join('\n');
  const html = [
    `<p>У вас <strong>${count}</strong> непрочитанных ${word} в Dream Body Academy.</p>`,
    `<p><a href="${link}">Открыть диалог</a></p>`,
    '<p style="color:#666;font-size:13px">Письмо приходит не чаще одного раза в час на диалог. ' +
      'Отключить можно в настройках профиля (уведомления по e-mail).</p>',
  ].join('\n');
  return { subject, text, html };
}
