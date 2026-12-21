import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adminTabsHtml, amIPlatformAdmin, checkEmailHtml, clubVerificationPageHtml, listClubVerifications, listTrainerVerifications,
  pendingTrainerNoticeHtml, setClubVerified, setTrainerVerified, trainerVerifiedFromProfile, verificationPageHtml,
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

// DBA-M19-1: club verification
test('club service calls: list_club_verifications and set_club_verified', async () => {
  const sb = fakeSb({ list_club_verifications: { data: [{ club_id: 'c1' }] }, set_club_verified: { data: '2026-12-21' } });
  assert.deepEqual(await listClubVerifications(sb), [{ club_id: 'c1' }]);
  assert.equal(await setClubVerified(sb, 'c1', false), '2026-12-21');
  assert.deepEqual(sb.calls[1], ['set_club_verified', { p_club_id: 'c1', p_verified: false }]);
  assert.deepEqual(await listClubVerifications(fakeSb({})), []);
  await assert.rejects(setClubVerified(fakeSb({ set_club_verified: { error: { message: 'platform admin only' } } }), 'c1', true),
    /platform admin only/);
});

test('adminTabsHtml: nothing with the flag off, current tab marked', () => {
  assert.equal(adminTabsHtml('trainers', false), '');
  const html = adminTabsHtml('clubs', true);
  assert.match(html, /href="#\/admin\/trainers"/);
  assert.match(html, /<a class="btnlink" href="#\/admin\/clubs" aria-current="page">Клубы<\/a>/);
  assert.equal((html.match(/aria-current/g) || []).length, 1);
  assert.doesNotMatch(verificationPageHtml({ status: 'loading', rows: [] }), /admin-tabs/, 'trainer page without clubs flag');
  assert.match(verificationPageHtml({ status: 'loading', rows: [], clubs: true }), /admin-tabs/);
});

test('clubVerificationPageHtml: pending and verified clubs, closed tag, owner, escaping, busy and error', () => {
  const rows = [
    { club_id: 'c1', name: 'Клуб <b>', city: 'Казань', owner_id: 'o1', owner_name: 'Ольга', owner_email: 'o@example.com',
      created_at: '2026-12-20T10:00:00Z', verified_at: null, is_active: true },
    { club_id: 'c2', name: 'Старый', city: null, owner_id: null, owner_name: null, owner_email: null,
      created_at: '2026-12-01T10:00:00Z', verified_at: '2026-12-02T10:00:00Z', is_active: false },
  ];
  const html = clubVerificationPageHtml({ status: 'ready', rows });
  assert.match(html, /data-verify-club-pending-count>1</);
  assert.match(html, /Клуб &lt;b&gt;/);
  assert.doesNotMatch(html, /Клуб <b>/);
  assert.match(html, /data-verify-club="c1" data-verify-value="true"/);
  assert.match(html, /data-verify-club="c2" data-verify-value="false"/);
  assert.match(html, /Владелец: Ольга · o@example.com/);
  assert.match(html, /Владелец: без имени/);
  assert.match(html, /<span class="tag">закрыт<\/span>/);
  assert.ok(html.indexOf('data-verify-club-row="c1"') < html.indexOf('data-verify-club-row="c2"'), 'pending first');
  assert.match(clubVerificationPageHtml({ status: 'ready', rows, busyId: 'c1' }), /data-verify-club="c1"[^>]*disabled>Сохраняем…/);
  assert.match(clubVerificationPageHtml({ status: 'ready', rows: [] }), /Новых клубов нет/);
  assert.match(clubVerificationPageHtml({ status: 'error', rows: [], error: 'нет <доступа>' }), /нет &lt;доступа&gt;/);
  assert.match(clubVerificationPageHtml({ status: 'loading', rows: [] }), /Загрузка…/);
});
