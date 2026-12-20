import { appBaseUrl, isAllowedOrigin, jsonResponse } from '../_shared/cors.ts';
import { createServiceClient, getRequestUser } from '../_shared/auth.ts';
import { logFailure, logWarning } from '../_shared/failure-log.js';
import { sendInvitationEmail } from '../_shared/invite-email.ts';
import {
  currentTokenKey,
  hashInvitationToken,
  issueInvitationArgs,
  newInvitationToken,
  openInvitationToken,
  tokenKeyForVersion,
} from '../_shared/invitation-token.js';

const env = (name: string) => Deno.env.get(name);
const NOT_VERIFIED = 'Аккаунт тренера ещё не подтверждён. Приглашать клиентов можно после проверки — обычно это занимает до одного рабочего дня.';

// Round 3 stage 1: inviting needs a VERIFIED trainer (profiles.trainer_verified_at, set by a
// platform admin). Before migration 20261220090000 is applied the RPC does not exist yet:
// then the old rule (account_role = 'trainer', checked above) applies for those minutes.
async function trainerVerified(service: ReturnType<typeof createServiceClient>, trainerId: string): Promise<boolean> {
  const { data, error } = await service.rpc('is_trainer_verified', { p_trainer_id: trainerId });
  if (!error) return data === true;
  if (error.code === 'PGRST202' || /is_trainer_verified/.test(error.message || '')) {
    logWarning('send-invite', 'verification-rpc-missing', error);
    return true;
  }
  throw error;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {}, 200);
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Метод не поддерживается' }, 405);
  if (!isAllowedOrigin(request.headers.get('origin'))) {
    return jsonResponse(request, { error: 'Источник запроса не поддерживается' }, 403);
  }

  // Which step failed, for the sanitised error log (see _shared/failure-log.js).
  let stage = 'auth';
  try {
    const user = await getRequestUser(request);
    if (!user) return jsonResponse(request, { error: 'Войдите в аккаунт тренера, чтобы пригласить клиента' }, 401);

    stage = 'request';
    const body = await request.json();
    stage = 'profile';
    const service = createServiceClient();
    const { data: profile, error: profileError } = await service
      .from('profiles').select('account_role').eq('id', user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.account_role !== 'trainer') {
      return jsonResponse(request, { error: 'Приглашать клиентов может только аккаунт тренера' }, 403);
    }
    stage = 'verification';
    if (!(await trainerVerified(service, user.id))) {
      return jsonResponse(request, { error: NOT_VERIFIED, code: 'trainer_not_verified' }, 403);
    }

    if (body.action === 'copy-link') {
      stage = 'copy-link';
      const invitationId = typeof body.invitation_id === 'string' ? body.invitation_id : '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(invitationId)) {
        return jsonResponse(request, { error: 'Приглашение не найдено' }, 400);
      }
      const { data: invitation, error: lookupError } = await service
        .from('client_invitations')
        // '*': token_version exists only after migration 20261220090000 (missing = 1).
        .select('*')
        .eq('id', invitationId)
        .eq('invited_by', user.id)
        .eq('status', 'pending')
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (!invitation) return jsonResponse(request, { error: 'Приглашение не найдено или уже принято' }, 404);
      if (!invitation.token_ciphertext || !invitation.token_iv) {
        return jsonResponse(request, {
          error: 'Ссылка для этого приглашения недоступна. Повторите приглашение после окончания паузы.',
        }, 409);
      }
      const token = await openInvitationToken(
        invitation.token_ciphertext, invitation.token_iv, tokenKeyForVersion(env, invitation.token_version));
      if (await hashInvitationToken(token) !== invitation.token_hash) {
        throw new Error('Stored invitation token is inconsistent');
      }
      const inviteUrl = new URL(appBaseUrl(request));
      inviteUrl.searchParams.set('invite', token);
      return jsonResponse(request, { invite_url: inviteUrl.toString(), expires_at: invitation.expires_at });
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(request, { error: 'Введите корректный email клиента' }, 400);
    }

    stage = 'issue';
    const token = newInvitationToken();
    const { data: invitation, error: invitationError } = await service.rpc(
      'issue_client_invitation',
      await issueInvitationArgs({ invitedBy: user.id, email, token, key: currentTokenKey(env) }),
    );
    if (invitationError) {
      const dbMessage = `${invitationError.message || ''} ${invitationError.details || ''}`;
      if (dbMessage.includes('resend_cooldown')) {
        return jsonResponse(request, {
          error: 'Повторно отправить приглашение можно не чаще одного раза в 24 часа.',
        }, 429);
      }
      if (dbMessage.includes('trainer_not_verified')) {
        return jsonResponse(request, { error: NOT_VERIFIED, code: 'trainer_not_verified' }, 403);
      }
      throw invitationError;
    }

    const inviteUrl = new URL(appBaseUrl(request));
    inviteUrl.searchParams.set('invite', token);

    stage = 'email';
    const delivery = await sendInvitationEmail(service, 'send-invite', email, inviteUrl.toString());
    const emailSent = delivery.sent;
    const emailErrorCode = delivery.errorCode || 'email_delivery_failed';

    stage = 'record';
    const deliveryStatus = emailSent ? 'sent' : 'failed';
    let deliveryRecorded = false;
    try {
      const { error: deliveryRecordError } = await service.rpc('record_client_invitation_delivery', {
        p_invitation_id: invitation.id,
        p_status: deliveryStatus,
        p_error_code: emailSent ? null : emailErrorCode,
      });
      deliveryRecorded = !deliveryRecordError;
      if (deliveryRecordError) logWarning('send-invite', 'record', deliveryRecordError);
    } catch (recordError) {
      deliveryRecorded = false;
      logWarning('send-invite', 'record', recordError);
    }

    return jsonResponse(request, {
      invite_url: inviteUrl.toString(),
      invitation_id: invitation.id,
      expires_at: invitation.expires_at,
      email_status: emailSent ? 'sent' : 'failed',
      delivery_recorded: deliveryRecorded,
      ...(emailSent ? {} : { email_error_code: emailErrorCode }),
    });
  } catch (error) {
    logFailure('send-invite', stage, error);
    const message = error instanceof Error ? error.message : 'Unable to create invitation';
    const status = /Invalid or expired session|Invalid authorization header/.test(message) ? 401 : 500;
    return jsonResponse(request, {
      error: status === 401
        ? 'Сессия недействительна. Войдите в аккаунт и попробуйте снова.'
        : 'Не удалось создать приглашение. Попробуйте позже.',
    }, status);
  }
});
