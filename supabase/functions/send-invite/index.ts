import { appBaseUrl, isAllowedOrigin, jsonResponse } from '../_shared/cors.ts';
import { createAnonClient, createServiceClient, getRequestUser } from '../_shared/auth.ts';
import { logFailure, logWarning } from '../_shared/failure-log.js';

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function tokenEncryptionKey(): Promise<CryptoKey> {
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret) throw new Error('Missing server configuration: SUPABASE_SERVICE_ROLE_KEY');
  const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid encrypted invitation token');
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

async function encryptToken(token: string): Promise<{ ciphertext: string; iv: string }> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    await tokenEncryptionKey(),
    new TextEncoder().encode(token),
  );
  return { ciphertext: toHex(new Uint8Array(ciphertext)), iv: toHex(nonce) };
}

async function decryptToken(ciphertext: string, iv: string): Promise<string> {
  const token = new TextDecoder().decode(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(iv) },
    await tokenEncryptionKey(),
    fromHex(ciphertext),
  ));
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid encrypted invitation token');
  return token;
}

function sanitizedErrorCode(error: { code?: string } | null): string {
  const code = error?.code;
  return code && /^[a-z0-9_-]{1,48}$/i.test(code) ? code : 'email_delivery_failed';
}

function isExistingAccount(error: { code?: string; message?: string }): boolean {
  return error.code === 'email_exists'
    || /already (?:been )?registered|already exists/i.test(error.message || '');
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

    if (body.action === 'copy-link') {
      stage = 'copy-link';
      const invitationId = typeof body.invitation_id === 'string' ? body.invitation_id : '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(invitationId)) {
        return jsonResponse(request, { error: 'Приглашение не найдено' }, 400);
      }
      const { data: invitation, error: lookupError } = await service
        .from('client_invitations')
        .select('id, token_hash, token_ciphertext, token_iv, expires_at')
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
      const token = await decryptToken(invitation.token_ciphertext, invitation.token_iv);
      if (await hashToken(token) !== invitation.token_hash) {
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
    const token = randomToken();
    const tokenHash = await hashToken(token);
    const sealedToken = await encryptToken(token);
    const { data: invitation, error: invitationError } = await service.rpc('issue_client_invitation', {
      p_invited_by: user.id,
      p_email: email,
      p_token_hash: tokenHash,
      p_token_ciphertext: sealedToken.ciphertext,
      p_token_iv: sealedToken.iv,
    });
    if (invitationError) {
      const dbMessage = `${invitationError.message || ''} ${invitationError.details || ''}`;
      if (dbMessage.includes('resend_cooldown')) {
        return jsonResponse(request, {
          error: 'Повторно отправить приглашение можно не чаще одного раза в 24 часа.',
        }, 429);
      }
      throw invitationError;
    }

    const inviteUrl = new URL(appBaseUrl(request));
    inviteUrl.searchParams.set('invite', token);

    stage = 'email';
    let emailSent = false;
    let emailErrorCode = 'email_delivery_failed';
    try {
      const { error: inviteError } = await service.auth.admin.inviteUserByEmail(email, {
        redirectTo: inviteUrl.toString(),
        data: { account_role: 'client' },
      });
      if (!inviteError) {
        emailSent = true;
      } else if (isExistingAccount(inviteError)) {
        const { error: linkError } = await createAnonClient().auth.signInWithOtp({
          email,
          options: {
            emailRedirectTo: inviteUrl.toString(),
            shouldCreateUser: false,
          },
        });
        if (!linkError) emailSent = true;
        else {
          emailErrorCode = sanitizedErrorCode(linkError);
          logWarning('send-invite', 'email-magic-link', linkError);
        }
      } else {
        emailErrorCode = sanitizedErrorCode(inviteError);
        logWarning('send-invite', 'email-invite', inviteError);
      }
    } catch (emailError) {
      emailErrorCode = 'email_delivery_failed';
      logWarning('send-invite', 'email', emailError);
    }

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
