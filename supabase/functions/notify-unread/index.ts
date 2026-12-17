import { jsonResponse } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/auth.ts';
import { logFailure, logWarning } from '../_shared/failure-log.js';
import { buildDigestEmail } from '../_shared/digest-mail.js';

// DBA-M12 unread-digest sender.
//
// Called by pg_cron (private.notify_unread_tick via pg_net) every 5 minutes
// and authenticated by the shared secret header `x-dba-cron-secret`, which
// must match the NOTIFY_CRON_SECRET function secret (verify_jwt is off in
// config.toml: cron has no user JWT).
//
// Disabled-by-default by design (approved plan, 2026-12-17):
//   * no NOTIFY_CRON_SECRET  -> every call answers { disabled: true };
//   * no RESEND_API_KEY      -> answers { disabled: true }, sends nothing,
//                               marks nothing. Setting the secret is all it
//                               takes to turn the digest on.
// The e-mail itself is built by _shared/digest-mail.js and contains only
// the unread count and a conversation link — never message text or audio.

const RESEND_URL = 'https://api.resend.com/emails';

function secretsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {}, 200);
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not supported' }, 405);

  const cronSecret = Deno.env.get('NOTIFY_CRON_SECRET');
  if (!cronSecret) {
    return jsonResponse(request, { disabled: true, reason: 'NOTIFY_CRON_SECRET is not set' });
  }
  const provided = request.headers.get('x-dba-cron-secret') ?? '';
  if (!secretsEqual(provided, cronSecret)) {
    return jsonResponse(request, { error: 'Unauthorized' }, 401);
  }

  const resendKey = Deno.env.get('RESEND_API_KEY');
  if (!resendKey) {
    // Deployed but off: the owner adds the Resend secret to enable sending.
    return jsonResponse(request, { disabled: true, reason: 'RESEND_API_KEY is not set' });
  }
  const from = Deno.env.get('RESEND_FROM') ?? 'DBA <onboarding@resend.dev>';
  const appUrl = Deno.env.get('APP_BASE_URL') ?? 'https://dba.geepix.art';

  let stage = 'candidates';
  try {
    const service = createServiceClient();
    const { data: candidates, error: candidatesError } = await service.rpc('get_digest_candidates', {
      p_min_age_seconds: 120,
      p_max_groups: 100,
    });
    if (candidatesError) throw candidatesError;

    let sent = 0;
    let failed = 0;
    for (const group of candidates ?? []) {
      stage = 'recipient';
      const { data: recipient, error: recipientError } = await service.auth.admin.getUserById(group.user_id);
      if (recipientError) throw recipientError;
      const email = recipient?.user?.email;
      if (!email) {
        logWarning('notify-unread', 'recipient', new Error(`no e-mail on file for a digest recipient`));
        continue;
      }

      stage = 'send';
      const mail = buildDigestEmail({
        unreadCount: Number(group.unread_count),
        conversationId: group.conversation_id,
        appUrl,
      });
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject: mail.subject, text: mail.text, html: mail.html }),
      });
      if (!res.ok) {
        failed++;
        logFailure('notify-unread', 'send', new Error(`Resend answered HTTP ${res.status}`));
        continue; // left unmarked: the next tick retries (still within the hourly limit)
      }

      stage = 'mark';
      const { error: markError } = await service.rpc('mark_digest_emailed', {
        p_notification_ids: group.notification_ids,
      });
      if (markError) throw markError;
      sent++;
    }

    return jsonResponse(request, { disabled: false, groups: (candidates ?? []).length, sent, failed });
  } catch (error) {
    logFailure('notify-unread', stage, error);
    return jsonResponse(request, { error: 'Digest run failed' }, 500);
  }
});
