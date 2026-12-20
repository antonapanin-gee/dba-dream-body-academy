import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amIPlatformAdmin, checkEmailHtml, listTrainerVerifications, pendingTrainerNoticeHtml, setTrainerVerified,
  trainerVerifiedFromProfile, verificationPageHtml,
} from '../js/supabase/trainer-verification.js';

/** @param {Record<string, { data?: any, error?: any }>} answers */
function fakeSb(answers) {
  /** @type {Array<[string, any]>} */
  const calls = [];
  return {
    calls,
    /** @param {string} fn @param {any} [args] */
    rpc: async (fn, args) => { calls.push([fn, args]); return answers[fn] || { data: null, error: null }; },
  };
}

test('trainerVerifiedFromProfile: only an unverified TRAINER is blocked; no column = the old rule', () => {
  assert.equal(trainerVerifiedFromProfile({ account_role: 'trainer', trainer_verified_at: null }), false);
  assert.equal(trainerVerifiedFromProfile({ account_role: 'trainer', trainer_verified_at: '2026-12-20T10:00:00Z' }), true);
  assert.equal(trainerVerifiedFromProfile({ account_role: 'trainer' }), true, 'before the migration');
  assert.equal(trainerVerifiedFromProfile({ account_role: 'client', trainer_verified_at: null }), true);
  assert.equal(trainerVerifiedFromProfile(null), true);
});

test('service calls: is_platform_admin (false on error), list, set', async () => {
  assert.equal(await amIPlatformAdmin(fakeSb({ is_platform_admin: { data: true } })), true);
  assert.equal(await amIPlatformAdmin(fakeSb({ is_platform_admin: { data: null, error: { code: 'PGRST202' } } })), false);
  const sb = fakeSb({ list_trainer_verifications: { data: [{ trainer_id: 't1' }] }, set_trainer_verified: { data: '2026-12-20' } });
  assert.deepEqual(await listTrainerVerifications(sb), [{ trainer_id: 't1' }]);
  assert.equal(await setTrainerVerified(sb, 't1', true), '2026-12-20');
  assert.deepEqual(sb.calls[1], ['set_trainer_verified', { p_trainer_id: 't1', p_verified: true }]);
  await assert.rejects(setTrainerVerified(fakeSb({ set_trainer_verified: { error: { message: 'platform admin only' } } }), 't1', true),
    /platform admin only/);
});

test('verificationPageHtml: pending first with «Подтвердить», verified with «Отозвать», everything escaped', () => {
  const html = verificationPageHtml({
    status: 'ready',
    busyId: 't2',
    rows: [
      { trainer_id: 't1', full_name: '<b>Новый</b>', email: 'new@x.io', created_at: '2026-12-19T10:00:00Z', verified_at: null },
      { trainer_id: 't2', full_name: 'Старый', email: 'old@x.io', created_at: '2026-12-01T10:00:00Z', verified_at: '2026-12-02T10:00:00Z' },
    ],
  });
  assert.match(html, /data-verify-pending-count>1</);
  assert.match(html, /data-verify-trainer="t1" data-verify-value="true"/);
  assert.match(html, /data-verify-trainer="t2" data-verify-value="false" disabled>Сохраняем…/);
  assert.ok(!html.includes('<b>Новый</b>') && html.includes('&lt;b&gt;Новый&lt;/b&gt;'));
  assert.match(verificationPageHtml({ status: 'loading', rows: [] }), /Загрузка/);
  assert.match(verificationPageHtml({ status: 'error', rows: [], error: '<x>' }), /&lt;x&gt;/);
  assert.match(verificationPageHtml({ status: 'ready', rows: [] }), /Новых тренеров нет/);
});

test('checkEmailHtml: sent / throttled / failed, the address escaped', () => {
  assert.match(checkEmailHtml({ status: 'check_email', email_sent: true }, 'a@b.cd'), /data-invite-check-email="sent"[\s\S]*a@b\.cd/);
  assert.match(checkEmailHtml({ status: 'check_email', throttled: true, email_sent: false }, 'a@b.cd'), /data-invite-check-email="throttled"/);
  assert.match(checkEmailHtml({ status: 'check_email', email_sent: false }, 'a@b.cd'), /data-invite-check-email="failed"/);
  assert.ok(checkEmailHtml({ email_sent: true }, '"><img>').includes('&quot;&gt;&lt;img&gt;'));
  assert.match(pendingTrainerNoticeHtml(), /data-trainer-pending[\s\S]*на проверке/);
});
