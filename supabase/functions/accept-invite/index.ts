import { createAnonClient, createServiceClient, getRequestUser } from '../_shared/auth.ts';
import { appBaseUrl, isAllowedOrigin, jsonResponse } from '../_shared/cors.ts';
import { logFailure } from '../_shared/failure-log.js';
import { sendInvitationEmail } from '../_shared/invite-email.ts';
import { hashInvitationToken } from '../_shared/invitation-token.js';
import {
  acceptPendingInvitations,
  loadPendingInvitations,
  pendingInvitationsGate,
} from '../_shared/pending-invitations.js';

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function validEmail(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validPassword(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 8
    && /[A-Za-z]/.test(value)
    && /\d/.test(value);
}

async function accountForInvitation(service: ReturnType<typeof createServiceClient>, email: string, password: string, fullName: string) {
  const { data: matches, error: lookupError } = await service.rpc('find_auth_user_for_invitation', {
    p_email: email,
  });
  if (lookupError) throw lookupError;
  const existing = matches?.[0];
  if (existing && existing.account_role !== 'client') {
    throw new RequestError('Принять приглашение можно только в аккаунте клиента', 403);
  }

  if (existing?.email_confirmed_at) {
    const { data, error } = await createAnonClient().auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      throw new RequestError('Войдите в существующий аккаунт и снова откройте ссылку-приглашение', 401);
    }
    return { user: data.user, session: data.session };
  }

  if (existing) {
    const { data, error } = await service.auth.admin.updateUserById(existing.user_id, {
      password,
      email_confirm: true,
      user_metadata: {
        account_role: 'client',
        full_name: fullName,
        registration_completed_at: new Date().toISOString(),
      },
    });
    if (error || !data.user) throw error || new Error('Unable to prepare the invited account');
  } else {
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        account_role: 'client',
        full_name: fullName,
        registration_completed_at: new Date().toISOString(),
      },
    });
    if (error || !data.user) throw error || new Error('Unable to create the client account');
  }

  const { data, error } = await createAnonClient().auth.signInWithPassword({ email, password });
  if (error || !data.user || !data.session) {
    throw error || new Error('Unable to sign in to the invited account');
  }
  return { user: data.user, session: data.session };
}

const SIGN_IN_REQUIRED = 'У вас уже есть аккаунт DBA с этим e-mail. Введите пароль от него — или войдите и снова откройте ссылку.';
const CONFIRM_EMAIL_FIRST = 'Подтвердите e-mail аккаунта (ссылка в письме DBA), затем снова откройте приглашение.';

// Round 3 stage 1: a v2 invitation link opened WITHOUT a session. Knowing the link and the
// address is not enough to take the address over: an existing confirmed account proves itself
// with its password; otherwise DBA e-mails a link to the invited address (at most one per
// 5 minutes per invitation) and the invitation is accepted only after that link brings the
// client back signed in with the e-mail confirmed.
async function anonymousV2(
  service: ReturnType<typeof createServiceClient>,
  request: Request,
  token: string,
  hash: string,
  email: string,
  body: Record<string, unknown>,
): Promise<{ response: Response } | { client: { user: any; session: any } }> {
  const { data: matches, error: lookupError } = await service.rpc('find_auth_user_for_invitation', { p_email: email });
  if (lookupError) throw lookupError;
  const existing = matches?.[0];
  if (existing && existing.account_role !== 'client') {
    throw new RequestError('Принять приглашение можно только в аккаунте клиента', 403);
  }
  if (existing?.email_confirmed_at) {
    if (typeof body.password !== 'string' || !body.password) {
      return { response: jsonResponse(request, { error: SIGN_IN_REQUIRED, code: 'sign_in_required' }, 409) };
    }
    const { data, error } = await createAnonClient().auth.signInWithPassword({ email, password: body.password });
    if (error || !data.user || !data.session) {
      throw new RequestError('Войдите в существующий аккаунт и снова откройте ссылку-приглашение', 401);
    }
    return { client: { user: data.user, session: data.session } };
  }

  const claim = await service.rpc('claim_invitation_verification_email', { p_token_hash: hash });
  // Before migration 20261220090000 (minutes during a deploy) there is no throttle yet.
  const missing = claim.error && (claim.error.code === 'PGRST202' || /claim_invitation_verification_email/.test(claim.error.message || ''));
  if (claim.error && !missing) throw claim.error;
  const allowed = missing ? true : claim.data;
  let sent = false;
  if (allowed === true) {
    const redirect = new URL(appBaseUrl(request));
    redirect.searchParams.set('invite', token);
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 120) : '';
    sent = (await sendInvitationEmail(service, 'accept-invite', email, redirect.toString(), fullName)).sent;
  }
  return {
    response: jsonResponse(request, {
      status: 'check_email',
      email_sent: sent,
      throttled: allowed !== true,
    }),
  };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return jsonResponse(request, {}, 200);
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Метод не поддерживается' }, 405);
  if (!isAllowedOrigin(request.headers.get('origin'))) {
    return jsonResponse(request, { error: 'Источник запроса не поддерживается' }, 403);
  }

  // Which step failed, for the sanitised error log (see _shared/failure-log.js).
  let stage = 'request';
  try {
    const body = await request.json();

    // Token-less actions for a client who arrived through a Supabase Auth e-mail
    // link (invite / magic link) whose `?invite=<token>` was not preserved. The
    // verified e-mail of the session identifies the invitations.
    if (body.action === 'list-pending' || body.action === 'accept-pending') {
      stage = body.action;
      const user = await getRequestUser(request);
      const service = createServiceClient();
      const denied = await pendingInvitationsGate(service, user);
      if (denied) {
        if (body.action === 'list-pending' && denied.status === 403) {
          return jsonResponse(request, { eligible: false, invitations: [], expired: 0, reason: denied.error });
        }
        return jsonResponse(request, { error: denied.error }, denied.status);
      }
      if (body.action === 'list-pending') {
        const { invitations, expired } = await loadPendingInvitations(service, user!.email!);
        return jsonResponse(request, { eligible: true, invitations, expired });
      }
      const result = await acceptPendingInvitations(service, { id: user!.id, email: user!.email! });
      return jsonResponse(request, {
        status: result.accepted.length ? 'accepted' : 'none',
        accepted: result.accepted.map(({ trainer_name, trainer_client_id }) => ({ trainer_name, trainer_client_id })),
        expired: result.expired,
        failed: result.failed,
      });
    }

    const token = typeof body.token === 'string' ? body.token : '';
    if (!/^[0-9a-f]{64}$/.test(token)) {
      return jsonResponse(request, { error: 'Ссылка-приглашение недействительна' }, 400);
    }

    stage = 'inspect';
    const service = createServiceClient();
    const hash = await hashInvitationToken(token);
    const { data: invitation, error: inspectError } = await service.rpc('inspect_client_invitation', {
      p_token_hash: hash,
    });
    if (inspectError) throw inspectError;
    if (invitation?.status === 'expired') {
      return jsonResponse(request, { error: 'Срок действия приглашения истёк. Попросите тренера прислать новую ссылку.' }, 410);
    }
    if (invitation?.status === 'revoked') {
      return jsonResponse(request, { error: 'Приглашение больше не действует. Попросите тренера прислать новую ссылку.' }, 410);
    }
    if (!invitation || invitation.status === 'invalid') {
      return jsonResponse(request, { error: 'Ссылка-приглашение недействительна' }, 404);
    }

    // token_version: 1 = issued before round 3 (old acceptance until it expires), 2 = needs a
    // confirmed e-mail. Missing (migration not applied yet) = 1.
    const version = Number(invitation.token_version ?? 1);

    stage = 'auth';
    const user = await getRequestUser(request);
    if (invitation.status === 'accepted' && !user) {
      return jsonResponse(request, { error: 'Это приглашение уже принято' }, 409);
    }
    if (user && version >= 2 && !user.email_confirmed_at) {
      return jsonResponse(request, { error: CONFIRM_EMAIL_FIRST, code: 'email_not_confirmed' }, 403);
    }
    let client: { user: any; session: any } | null = user
      ? { user, session: null }
      : null;
    if (!client) {
      const email = validEmail(body.email) ? body.email.trim().toLowerCase() : '';
      if (!email || email !== String(invitation.email).toLowerCase()) {
        return jsonResponse(request, { error: 'Укажите email, на который отправлено приглашение' }, 400);
      }
      // v2 always; a v1 link opened without a password (the new form) takes the same safe path.
      if (version >= 2 || typeof body.password !== 'string' || !body.password) {
        stage = 'verify-email';
        const outcome = await anonymousV2(service, request, token, hash, email, body);
        if ('response' in outcome) return outcome.response;
        client = outcome.client;
      }
    }
    if (!client) {
      const email = String(body.email).trim().toLowerCase();
      if (!validPassword(body.password)) {
        return jsonResponse(request, { error: 'Пароль должен содержать не менее 8 символов, буквы и цифры' }, 400);
      }
      stage = 'account';
      client = await accountForInvitation(
        service,
        email,
        body.password,
        typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 120) : '',
      );
    }

    if (!client.user.email || client.user.email.toLowerCase() !== String(invitation.email).toLowerCase()) {
      return jsonResponse(request, { error: 'Войдите с email клиента, на который отправлено приглашение' }, 403);
    }

    stage = 'profile';
    const { data: profile, error: profileError } = await service
      .from('profiles').select('account_role').eq('id', client.user.id).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.account_role !== 'client') {
      return jsonResponse(request, { error: 'Принять приглашение может только аккаунт клиента' }, 403);
    }

    stage = 'accept';
    const { data: result, error: acceptError } = await service.rpc('accept_client_invitation', {
      p_token_hash: hash,
      p_client_id: client.user.id,
      p_client_email: client.user.email,
    });
    if (acceptError) throw acceptError;
    if (result?.status === 'expired') {
      return jsonResponse(request, { error: 'Срок действия приглашения истёк. Попросите тренера прислать новую ссылку.' }, 410);
    }
    if (result?.status !== 'accepted') {
      return jsonResponse(request, { error: 'Ссылка недействительна или приглашение принято другим аккаунтом' }, 409);
    }

    return jsonResponse(request, {
      status: result.status,
      ...(client.session ? {
        session: {
          access_token: client.session.access_token,
          refresh_token: client.session.refresh_token,
        },
      } : {}),
    });
  } catch (error) {
    const status = error instanceof RequestError
      ? error.status
      : error instanceof Error && /Invalid or expired session|Invalid authorization header/.test(error.message) ? 401 : 500;
    if (status >= 500) logFailure('accept-invite', stage, error);
    return jsonResponse(request, {
      error: status === 401
        ? 'Сессия недействительна. Войдите в аккаунт и попробуйте снова.'
        : 'Не удалось принять приглашение. Проверьте данные и попробуйте снова.',
    }, status);
  }
});
