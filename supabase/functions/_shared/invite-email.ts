// The Auth e-mail that carries an invitation link (send-invite) or the confirmation link a
// client gets when they open a v2 invitation without a session (accept-invite).
//   new address / never confirmed -> Auth «invite» letter (creates or refreshes the
//                                    unconfirmed user; the click confirms the e-mail);
//   the address already has an account -> Auth sign-in link (magic link, no new user).
// The link lands on `redirectTo` (the app with ?invite=<token>), signed in, e-mail confirmed.
import { createAnonClient, createServiceClient } from './auth.ts';
import { logWarning } from './failure-log.js';

function sanitizedErrorCode(error: { code?: string } | null): string {
  const code = error?.code;
  return code && /^[a-z0-9_-]{1,48}$/i.test(code) ? code : 'email_delivery_failed';
}

function isExistingAccount(error: { code?: string; message?: string }): boolean {
  return error.code === 'email_exists'
    || /already (?:been )?registered|already exists/i.test(error.message || '');
}

export async function sendInvitationEmail(
  service: ReturnType<typeof createServiceClient>,
  fn: string,
  email: string,
  redirectTo: string,
  fullName = '',
): Promise<{ sent: boolean; errorCode: string }> {
  try {
    const { error: inviteError } = await service.auth.admin.inviteUserByEmail(email, {
      redirectTo,
      data: { account_role: 'client', ...(fullName ? { full_name: fullName } : {}) },
    });
    if (!inviteError) return { sent: true, errorCode: '' };
    if (!isExistingAccount(inviteError)) {
      logWarning(fn, 'email-invite', inviteError);
      return { sent: false, errorCode: sanitizedErrorCode(inviteError) };
    }
    const { error: linkError } = await createAnonClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
    });
    if (!linkError) return { sent: true, errorCode: '' };
    logWarning(fn, 'email-magic-link', linkError);
    return { sent: false, errorCode: sanitizedErrorCode(linkError) };
  } catch (emailError) {
    logWarning(fn, 'email', emailError);
    return { sent: false, errorCode: 'email_delivery_failed' };
  }
}
