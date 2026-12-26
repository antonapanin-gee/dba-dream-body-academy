import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerClub, askToJoin, clientClubHtml, clubCabinetHtml, clubDirectoryHtml, clubErrorMessage, clubNames, endMembership,
  getClubOverview, inviteAdmin, inviteTrainer, leaveClubLink, linkClubHtml, listMyLinkClubs, myClubsHtml, proposeClub,
  registerClub, respondMembership, searchTrainers, setClubPackagePaid, setClubReminderDefaults, reminderDefaultsText,
  clubPackagesHtml, clubRemindersHtml, clubDefaultsNoteHtml, grantConsent, revokeConsent, listClubConsents, listMyConsents,
  getClubDashboard, listClubAudit, clubPeriod, clubDashboardHtml, clubAuditHtml, auditActionLabel, clientConsentHtml,
} from '../js/supabase/club.js';

/** A fake supabase client that records calls. @param {Record<string, any>} [answers] */
function fakeSb(answers = {}) {
  /** @type {any[]} */
  const calls = [];
  const builder = (/** @type {string} */ table) => {
    /** @type {any[]} */
    const chain = [];
    const b = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'then') {
          calls.push([`from:${table}`, chain]);
          return (/** @type {any} */ res) => res(answers[`from:${table}`] || { data: [], error: null });
        }
        return (/** @type {any[]} */ ...args) => { chain.push([prop, ...args]); return b; };
      },
    });
    return b;
  };
  return {
    calls,
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
    from: builder,
    rpc: async (/** @type {string} */ fn, /** @type {any} */ args) => { calls.push([fn, args]); return answers[fn] || { data: null, error: null }; },
  };
}

test('club RPC wrappers send the right arguments', async () => {
  const sb = fakeSb({ get_club_overview: { data: { my_role: 'owner' } } });
  assert.deepEqual(await getClubOverview(sb, 'c1'), { my_role: 'owner' });
  await inviteTrainer(sb, 'c1', 't1');
  await inviteAdmin(sb, 'c1', 'a@example.com');
  await askToJoin(sb, 'c1');
  await respondMembership(sb, 'm1', /** @type {any} */ (1));
  await endMembership(sb, 'm1');
  await proposeClub(sb, 'l1', 'c1');
  await answerClub(sb, 'l1', false);
  await leaveClubLink(sb, 'l1');
  assert.deepEqual(sb.calls.map((c) => c[0]), ['get_club_overview', 'invite_club_member', 'invite_club_member', 'request_to_join_club',
    'respond_club_membership', 'end_club_membership', 'attach_link_to_club', 'respond_club_link', 'detach_link_from_club']);
  assert.deepEqual(sb.calls[1][1], { p_club_id: 'c1', p_role: 'trainer', p_user_id: 't1', p_email: null });
  assert.deepEqual(sb.calls[2][1], { p_club_id: 'c1', p_role: 'admin', p_user_id: null, p_email: 'a@example.com' });
  assert.deepEqual(sb.calls[4][1], { p_membership_id: 'm1', p_accept: true });
  assert.deepEqual(sb.calls[7][1], { p_link_id: 'l1', p_accept: false });
  await assert.rejects(inviteTrainer(fakeSb({ invite_club_member: { error: { message: 'boom', code: '42501' } } }), 'c1', 't1'));
});

test('searchTrainers: verified trainers only, short or wildcard input asks nothing', async () => {
  const sb = fakeSb({ 'from:profiles': { data: [{ id: 't1', full_name: 'Анна' }] } });
  assert.deepEqual(await searchTrainers(sb, ' а '), []);
  assert.equal(sb.calls.length, 0);
  assert.deepEqual(await searchTrainers(sb, 'Ан%на'), [{ id: 't1', full_name: 'Анна' }]);
  const chain = sb.calls[0][1];
  assert.ok(chain.some((c) => c[0] === 'eq' && c[1] === 'account_role' && c[2] === 'trainer'));
  assert.ok(chain.some((c) => c[0] === 'not' && c[1] === 'trainer_verified_at'));
  assert.ok(chain.some((c) => c[0] === 'ilike' && c[2] === '%Ан на%'), 'the wildcard is not passed through');
});

test('registerClub drops empty fields; listMyLinkClubs filters by side; clubNames maps ids', async () => {
  const sb = fakeSb({ 'from:clubs': { data: [{ id: 'c1', name: 'Студия' }] } });
  await registerClub(sb, { name: ' Студия ', city: 'Казань', district: ' ' });
  assert.deepEqual(sb.calls[0][1].find((c) => c[0] === 'insert')[1], { name: 'Студия', city: 'Казань' });
  await listMyLinkClubs(sb, 'client');
  assert.ok(sb.calls[1][1].some((c) => c[0] === 'eq' && c[1] === 'client_id' && c[2] === 'me'));
  assert.deepEqual(await clubNames(sb, /** @type {any} */ (['c1', 'c1', null])), { c1: 'Студия' });
  assert.deepEqual(await clubNames(sb, []), {});
});

test('clubErrorMessage: plain Russian for the server refusals', () => {
  assert.match(clubErrorMessage({ message: 'no club account with this e-mail' }), /Нет аккаунта клуба/);
  assert.match(clubErrorMessage({ message: 'x', code: '23505' }), /уже в клубе/);
  assert.match(clubErrorMessage({ message: 'the club is not verified yet' }), /на проверке/);
  assert.match(clubErrorMessage({ message: 'the proposal is no longer valid' }), /больше не действует/);
  assert.match(clubErrorMessage({ message: 'x', code: '42501' }), /Недостаточно прав/);
  assert.equal(clubErrorMessage({ message: 'other' }), 'other');
});

test('myClubsHtml: invitations with answers, requests and clubs with «Выйти»; owner rows and ended ones hidden', () => {
  const html = myClubsHtml([
    { id: 'm1', role: 'trainer', status: 'invited', club: { name: 'Клуб <1>', city: 'Казань' } },
    { id: 'm2', role: 'trainer', status: 'requested', club: { name: 'Второй' } },
    { id: 'm3', role: 'trainer', status: 'active', club: { name: 'Третий' } },
    { id: 'm4', role: 'trainer', status: 'left', club: { name: 'Бывший' } },
    { id: 'm5', role: 'owner', status: 'active', club: { name: 'Свой' } },
  ], { busyId: 'm3' });
  assert.match(html, /Клуб &lt;1&gt;/);
  assert.match(html, /data-club-answer="m1" data-club-accept="true"/);
  assert.match(html, /data-club-leave="m2"[^>]*>Отозвать/);
  assert.match(html, /data-club-leave="m3" disabled>Выйти из клуба/);
  assert.doesNotMatch(html, /Бывший|Свой/);
  assert.match(html, /клиенты останутся с вами/);
  assert.equal(myClubsHtml([]), '');
});

test('linkClubHtml: in a club / proposed / can propose / nothing to offer', () => {
  const names = { c1: 'Студия' };
  assert.match(linkClubHtml({ link: { id: 'l1', club_id: 'c1' }, clubs: [], clubNames: names }), /в клубе <b>Студия<\/b>[\s\S]*data-link-club-leave="l1"/);
  assert.match(linkClubHtml({ link: { id: 'l1', club_proposed_id: 'c1' }, clubs: [], clubNames: names }), /ждём согласия клиента[\s\S]*Отменить предложение/);
  const offer = linkClubHtml({ link: { id: 'l1' }, clubs: [{ id: 'c1', name: 'Студия' }], clubNames: names });
  assert.match(offer, /<option value="c1">Студия<\/option>/);
  assert.match(offer, /data-link-club-propose="l1"/);
  assert.match(offer, /Анкету, вес и фото клуб не видит/);
  assert.equal(linkClubHtml({ link: { id: 'l1' }, clubs: [], clubNames: names }), '');
  assert.equal(linkClubHtml({ link: null, clubs: [], clubNames: names }), '');
});

test('clientClubHtml: the proposal says what the club sees; in a club — leave', () => {
  const html = clientClubHtml([
    { id: 'l1', club_proposed_id: 'c1', trainer: { full_name: 'Анна' } },
    { id: 'l2', club_id: 'c2', trainer: { full_name: 'Олег' } },
    { id: 'l3' },
  ], { c1: 'Студия', c2: 'Зал' });
  assert.match(html, /Анна предлагает вести вас в клубе <b>Студия<\/b>/);
  assert.match(html, /Анкету, вес, замеры и фото прогресса клуб не видит/);
  assert.match(html, /data-client-club-answer="l1" data-club-accept="true"/);
  assert.match(html, /с Олег в клубе <b>Зал<\/b>[\s\S]*data-client-club-leave="l2"/);
  assert.doesNotMatch(html, /l3/);
});

test('clubDirectoryHtml: filter, «Попроситься тренером» for trainers, states', () => {
  const clubs = [{ id: 'c1', name: 'Студия', city: 'Казань' }, { id: 'c2', name: 'Зал', city: 'Омск' }, { id: 'c3', name: 'Арена', city: 'Тула' }];
  const html = clubDirectoryHtml({ status: 'ready', clubs, q: '', canAsk: true, mine: { c2: 'requested', c3: 'active' } });
  assert.match(html, /data-club-ask="c1"/);
  assert.match(html, /заявка отправлена/);
  assert.match(html, /вы в клубе/);
  assert.doesNotMatch(clubDirectoryHtml({ status: 'ready', clubs, canAsk: false }), /data-club-ask/);
  const found = clubDirectoryHtml({ status: 'ready', clubs, q: 'омск' });
  assert.match(found, /Зал/);
  assert.doesNotMatch(found, /Студия/);
  assert.match(clubDirectoryHtml({ status: 'ready', clubs: [] }), /Клубов пока нет/);
  assert.match(clubDirectoryHtml({ status: 'loading', clubs: [] }), /Загрузка/);
});

const overview = (/** @type {any} */ extra = {}) => ({
  club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: '2026-12-21T00:00:00Z' },
  my_role: 'owner',
  members: [
    { membership_id: 'o', user_id: 'u0', full_name: 'Владелец', role: 'owner', status: 'active' },
    { membership_id: 'm1', user_id: 'u1', full_name: 'Тренер <А>', role: 'trainer', status: 'active', joined_at: '2026-12-20T00:00:00Z' },
    { membership_id: 'm2', user_id: 'u2', full_name: 'Просится', role: 'trainer', status: 'requested' },
    { membership_id: 'm3', user_id: 'u3', full_name: 'Приглашён', role: 'trainer', status: 'invited' },
    { membership_id: 'm4', user_id: 'u4', full_name: 'Админ', role: 'admin', status: 'active' },
  ],
  clients: [{ link_id: 'l1', client_name: 'Клиент', trainer_name: 'Тренер <А>', status: 'active', started_at: '2026-12-01T00:00:00Z' }],
  pending_proposals: 2,
  ...extra,
});

test('clubCabinetHtml: registration when the account has no club', () => {
  const html = clubCabinetHtml({ status: 'ready', memberships: [] });
  assert.match(html, /Регистрация клуба/);
  assert.match(html, /data-club-field="name"/);
  assert.match(html, /проверит администратор Fito/);
});

test('clubCabinetHtml: owner of a verified club — trainers, requests, invite search, clients, admins', () => {
  const html = clubCabinetHtml({
    status: 'ready', clubId: 'c1', overview: overview(),
    memberships: [{ id: 'o', club_id: 'c1', role: 'owner', status: 'active', club: { name: 'Студия' } }],
    search: { q: 'Ан', status: 'ready', results: [{ id: 'u1', full_name: 'Тренер <А>' }, { id: 'u9', full_name: 'Новый' }] },
  });
  assert.match(html, /data-club-verified/);
  assert.match(html, /Тренер &lt;А&gt;/);
  assert.match(html, /data-club-remove="m1"[^>]*>Исключить/);
  assert.match(html, /Просятся в клуб[\s\S]*data-club-answer="m2" data-club-accept="true"/);
  assert.match(html, /Приглашены[\s\S]*data-club-remove="m3"[^>]*>Отозвать/);
  assert.match(html, /data-club-invite-trainer="u9"/);
  assert.doesNotMatch(html, /data-club-invite-trainer="u1"/, 'members are not offered again');
  assert.match(html, /data-club-client="l1"/);
  assert.match(html, /Ждут согласия клиента: 2/);
  assert.match(html, /data-club-invite-admin/);
  assert.match(html, /забирает своих клиентов/);
  assert.match(html, /Анкету, вес, замеры и фото клуб не видит/);
});

test('clubCabinetHtml: an admin cannot invite admins; a pending club cannot invite at all', () => {
  const memberships = [{ id: 'm4', club_id: 'c1', role: 'admin', status: 'active', club: { name: 'Студия' } }];
  const admin = clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: overview({ my_role: 'admin' }), memberships });
  assert.doesNotMatch(admin, /data-club-invite-admin/);
  assert.match(admin, /data-club-trainer-q/);
  const pending = clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: overview({ club: { id: 'c1', name: 'Студия', verified_at: null } }), memberships });
  assert.match(pending, /data-club-pending/);
  assert.doesNotMatch(pending, /data-club-trainer-q/);
  assert.match(pending, /откроются после подтверждения/);
  assert.match(clubCabinetHtml({ status: 'error', memberships: [], error: 'нет <доступа>' }), /нет &lt;доступа&gt;/);
});

// DBA-M19-3: club packages, the cash desk, reminder defaults
test('cash desk and defaults RPCs', async () => {
  const sb = fakeSb();
  await setClubPackagePaid(sb, 'p1', true);
  await setClubReminderDefaults(sb, 'c1', { day_before: true, hour_before: false, email: true });
  assert.deepEqual(sb.calls[0], ['set_package_paid', { p_id: 'p1', p_paid: true }]);
  assert.deepEqual(sb.calls[1], ['set_club_reminder_defaults', { p_club_id: 'c1', p_day_before: true, p_hour_before: false, p_email: true }]);
});

test('reminderDefaultsText', () => {
  assert.equal(reminderDefaultsText(null), 'выключены');
  assert.equal(reminderDefaultsText({ day_before: false, hour_before: false, email: true }), 'выключены');
  assert.equal(reminderDefaultsText({ day_before: true, hour_before: true, email: true }), 'за день и за час, в приложении и по e-mail');
  assert.equal(reminderDefaultsText({ day_before: false, hour_before: true, email: false }), 'за час, только в приложении');
});

test('clubPackagesHtml: unpaid first with «Отметить оплату», paid with who and «Снять отметку»', () => {
  const html = clubPackagesHtml([
    { id: 'p1', client_name: 'Анна <A>', trainer_name: 'Тренер', title: 'Пакет 8', sessions_total: 8, sessions_used: 3, ends_on: '2027-01-20', paid_at: null },
    { id: 'p2', client_name: 'Борис', trainer_name: 'Тренер', title: 'Пакет 4', sessions_total: 4, sessions_used: 4, paid_at: '2026-12-21T10:00:00Z', paid_by_name: 'Касса' },
  ], { busyId: 'p2' });
  assert.match(html, /Анна &lt;A&gt;/);
  assert.match(html, /осталось 5 из 8/);
  assert.match(html, /data-club-paid="p1" data-club-paid-value="true"[^>]*>Отметить оплату/);
  assert.match(html, /Касса[\s\S]*data-club-paid="p2" data-club-paid-value="false" disabled>Снять отметку/);
  assert.match(html, /не оплачено: 1/);
  assert.match(html, /наравне с тренером/);
  assert.match(clubPackagesHtml([]), /Активных пакетов у клиентов клуба нет/);
});

test('clubRemindersHtml and the trainer note', () => {
  const html = clubRemindersHtml({ day_before: false, hour_before: true, email: false });
  assert.match(html, /Сейчас: за час, только в приложении/);
  assert.match(html, /data-club-rem="day">/);
  assert.match(html, /data-club-rem="hour" checked/);
  assert.match(clubRemindersHtml(null), /Сейчас: выключены/);
  const note = clubDefaultsNoteHtml([{ club_id: 'c1', day_before: true, hour_before: false, email: true }, { club_id: 'c2', day_before: false, hour_before: false, email: false }], { c1: 'Студия', c2: 'Зал' });
  assert.match(note, /<b>Студия<\/b> — за день, в приложении и по e-mail/);
  assert.doesNotMatch(note, /Зал/);
  assert.equal(clubDefaultsNoteHtml([], {}), '');
});

test('clubCabinetHtml shows packages and reminder defaults when the overview has them', () => {
  const memberships = [{ id: 'o', club_id: 'c1', role: 'owner', status: 'active', club: { name: 'Студия' } }];
  const ov = { ...overview(), packages: [{ id: 'p1', client_name: 'Клиент', title: 'Пакет', sessions_total: 4, sessions_used: 1, paid_at: null }], reminder_defaults: null };
  const html = clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: ov, memberships });
  assert.match(html, /data-club-packages/);
  assert.match(html, /data-club-reminders/);
  assert.doesNotMatch(clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: overview(), memberships }), /data-club-packages|data-club-reminders/, 'before the migration: nothing');
});

// DBA-M19-4: consents, the dashboard, the journal
test('consent, dashboard and journal services', async () => {
  const sb = fakeSb({ 'from:club_client_consents': { data: [{ client_id: 'k1' }, { client_id: 'k2' }], error: null }, list_club_audit: { data: [{ id: 1 }] } });
  await grantConsent(sb, 'c1');
  await revokeConsent(sb, 'c1');
  assert.deepEqual(await listClubConsents(sb, 'c1'), ['k1', 'k2']);
  await getClubDashboard(sb, 'c1', { from: '2026-12-01', to: '2026-12-21' });
  assert.deepEqual(await listClubAudit(sb, 'c1'), [{ id: 1 }]);
  assert.deepEqual(sb.calls[0], ['grant_club_consent', { p_club_id: 'c1', p_scope: 'progress' }]);
  assert.deepEqual(sb.calls[1], ['revoke_club_consent', { p_club_id: 'c1', p_scope: 'progress' }]);
  const q = sb.calls[2][1].map((/** @type {any[]} */ c) => c[0]);
  assert.deepEqual(q, ['select', 'eq', 'eq', 'is'], 'only open (not revoked) progress consents of the club');
  assert.deepEqual(sb.calls[3], ['get_club_dashboard', { p_club_id: 'c1', p_from: '2026-12-01', p_to: '2026-12-21' }]);
  assert.deepEqual(sb.calls[4], ['list_club_audit', { p_club_id: 'c1', p_limit: 50 }]);
  const mine = fakeSb({ 'from:club_client_consents': { data: [{ club_id: 'c1', revoked_at: null }], error: null } });
  assert.equal((await listMyConsents(mine)).length, 1);
  assert.deepEqual(mine.calls[0][1].find((/** @type {any[]} */ c) => c[0] === 'eq'), ['eq', 'client_id', 'me']);
});

test('clubPeriod: the last N days up to today, unknown N = 30', () => {
  const now = new Date(2026, 11, 21);
  assert.deepEqual(clubPeriod(7, now), { days: 7, from: '2026-12-15', to: '2026-12-21' });
  assert.deepEqual(clubPeriod(30, now), { days: 30, from: '2026-11-22', to: '2026-12-21' });
  assert.equal(clubPeriod(/** @type {any} */ (5), now).days, 30);
});

test('clubDashboardHtml: tiles, trainers, period select; loading and error', () => {
  const html = clubDashboardHtml({
    totals: { trainers: 2, clients: 3, planned: 10, completed: 7, adherence_pct: 70, retained_4w: 1, retention_pct: 33 },
    packages: { active: 4, unpaid: 2, ending: 1 },
    trainers: [{ trainer_id: 't1', full_name: 'Тренер <Т>', clients: 3, planned: 10, completed: 7 }, { trainer_id: 't2', full_name: 'У', clients: 0, planned: 0, completed: 0 }],
  }, { days: 7 });
  assert.match(html, /data-club-tile="clients"><b>3<\/b>/);
  assert.match(html, /7 из 10/);
  assert.match(html, /выполнение 70%/);
  assert.match(html, /data-club-tile="retention"><b>33%<\/b>/);
  assert.match(html, /data-club-tile="unpaid"><b>2<\/b>/);
  assert.match(html, /Тренер &lt;Т&gt;/);
  assert.match(html, /data-club-dash-trainer="t2"><td>У<\/td><td>0<\/td><td>0 из 0<\/td><td>—<\/td>/);
  assert.match(html, /<option value="7" selected>/);
  assert.match(clubDashboardHtml(null), /Загрузка…/);
  assert.match(clubDashboardHtml(null, { error: 'Нет доступа' }), /Нет доступа/);
  assert.match(clubDashboardHtml({ totals: {}, packages: {}, trainers: [] }), /нет активных тренеров/);
});

test('clubAuditHtml and the action labels', () => {
  assert.equal(auditActionLabel('package_paid'), 'оплата отмечена');
  assert.equal(auditActionLabel('unknown_x'), 'unknown_x');
  const html = clubAuditHtml([{ id: 5, created_at: '2026-12-21T10:00:00Z', action: 'consent_granted', actor_name: 'Анна', target_name: 'Анна' }]);
  assert.match(html, /data-club-audit-row="5"/);
  assert.match(html, /клиент открыл прогресс клубу · <b>Анна<\/b>/);
  assert.match(clubAuditHtml([]), /Записей пока нет/);
});

test('clientConsentHtml: off by default, the switch, what the club never sees', () => {
  const off = clientConsentHtml({ clubId: 'c1', clubName: 'Студия', on: false });
  assert.match(off, /Мой клуб видит мой прогресс/);
  assert.match(off, /выключено/);
  assert.match(off, /data-client-consent="c1" data-consent-value="true"[^>]*>Открыть прогресс клубу/);
  assert.match(off, /Анкету, медицинские данные, фото и переписку клуб не видит никогда/);
  const on = clientConsentHtml({ clubId: 'c1', clubName: 'Студия', on: true, busy: true });
  assert.match(on, /data-consent-value="false" disabled>Закрыть прогресс от клуба/);
  assert.match(on, /Кто выгружал мои отчёты/);
});

test('clientClubHtml shows the consent only when the consents are known', () => {
  const links = [{ id: 'l1', club_id: 'c1', trainer: { full_name: 'Тренер' } }];
  assert.doesNotMatch(clientClubHtml(links, { c1: 'Студия' }), /data-client-consent/);
  assert.match(clientClubHtml(links, { c1: 'Студия' }, { consents: { c1: true } }), /data-consent-value="false"/);
  assert.match(clientClubHtml(links, { c1: 'Студия' }, { consents: {} }), /data-consent-value="true"/);
});

test('clubCabinetHtml: dashboard, a report link for consented clients only, the journal', () => {
  const memberships = [{ id: 'o', club_id: 'c1', role: 'owner', status: 'active', club: { name: 'Студия' } }];
  const ov = { ...overview(), clients: [{ link_id: 'l1', client_id: 'k1', client_name: 'А' }, { link_id: 'l2', client_id: 'k2', client_name: 'Б' }] };
  const html = clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: ov, memberships, consents: ['k2'], dashboard: null, audit: [] });
  assert.match(html, /data-club-dashboard/);
  assert.match(html, /data-club-audit/);
  assert.doesNotMatch(html, /data-club-report="k1"/);
  assert.match(html, /data-club-report="k2" href="#\/club\/report\/k2"/);
  assert.match(html, /только если клиент сам открыл клубу свой прогресс/);
  const before = clubCabinetHtml({ status: 'ready', clubId: 'c1', overview: ov, memberships });
  assert.doesNotMatch(before, /data-club-dashboard|data-club-audit|data-club-report/, 'before the migration: nothing new');
});
test('M19: quick invitation for verified club and secondary removal action',()=>{
 const state={status:'ready',clubId:'c1',overview:overview(),memberships:[{role:'owner',status:'active',club_id:'c1'}]};
 const html=clubCabinetHtml({...state,teamV21:true});
 assert.match(html,/data-club-jump-invite/);
 assert.match(html,/<details class="club-member-actions"><summary>Действия<\/summary><button[^>]+data-club-remove="m1"/);
 assert.doesNotMatch(clubCabinetHtml(state),/data-club-jump-invite|club-member-actions/);
 assert.doesNotMatch(clubCabinetHtml({...state,teamV21:true,overview:overview({club:{verified_at:null}})}),/data-club-jump-invite/);
});
