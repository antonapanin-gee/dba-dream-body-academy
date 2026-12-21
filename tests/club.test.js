import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerClub, askToJoin, clientClubHtml, clubCabinetHtml, clubDirectoryHtml, clubErrorMessage, clubNames, endMembership,
  getClubOverview, inviteAdmin, inviteTrainer, leaveClubLink, linkClubHtml, listMyLinkClubs, myClubsHtml, proposeClub,
  registerClub, respondMembership, searchTrainers,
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
  assert.match(html, /проверит администратор DBA/);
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
