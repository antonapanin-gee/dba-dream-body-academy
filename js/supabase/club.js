// @ts-check
// Раунд 3, этап 3 — DBA-M19-2 «Клубный режим»: the club on Supabase (migration 20261221110000).
//   * the club account (owner / admin): «Мой клуб» — status, trainers (active, invited, asking),
//     invite a verified trainer by name, the owner invites an admin by e-mail, the club's clients;
//   * a trainer: club invitations, own clubs, «Попроситься в клуб», propose a client to the club;
//   * a client: agree or decline the trainer's proposal, leave the club (keeps the trainer).
// The club sees a client only after the client agreed, and only name and avatar (get_club_overview).
// Service functions take the supabase client first; the rest are pure (browser.js PURE).
import { unwrap } from './client.js';

/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @param {any} sb */
async function me(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Not signed in');
  return user.id;
}

// ------------------------------------------------------------------ services

/** My own memberships (any status) with the club. @param {any} sb */
export async function listMyMemberships(sb) {
  const uid = await me(sb);
  return unwrap(await sb.from('club_memberships')
    .select('id, club_id, role, status, created_at, joined_at, club:clubs(id, name, city, verified_at, is_active)')
    .eq('user_id', uid).order('created_at', { ascending: true })) || [];
}

/** The staff screen. @param {any} sb @param {string} clubId */
export async function getClubOverview(sb, clubId) {
  return unwrap(await sb.rpc('get_club_overview', { p_club_id: clubId }));
}

/** Verified clubs for the directory. @param {any} sb */
export async function listVerifiedClubs(sb) {
  return unwrap(await sb.from('clubs').select('id, name, city, district, country, description, verified_at')
    .eq('is_active', true).not('verified_at', 'is', null).order('name')) || [];
}

/** A club account registers a club (it becomes the owner; the club waits for verification). @param {any} sb @param {{ name: string, city: string, district?: string, contact_email?: string, contact_phone?: string }} f */
export async function registerClub(sb, f) {
  const row = Object.fromEntries(Object.entries({
    name: f.name?.trim(), city: f.city?.trim(), district: f.district?.trim(),
    contact_email: f.contact_email?.trim(), contact_phone: f.contact_phone?.trim(),
  }).filter(([, v]) => v));
  return unwrap(await sb.from('clubs').insert(row).select('id, name, city, verified_at').single());
}

/** Verified trainers by name (the trainer directory). @param {any} sb @param {string} q */
export async function searchTrainers(sb, q) {
  const term = String(q || '').trim().replace(/[%_,()]/g, ' ').trim();
  if (term.length < 2) return [];
  return unwrap(await sb.from('profiles').select('id, full_name, avatar_url')
    .eq('account_role', 'trainer').not('trainer_verified_at', 'is', null)
    .ilike('full_name', `%${term}%`).order('full_name').limit(10)) || [];
}

/** @param {any} sb @param {string} clubId @param {string} trainerId */
export async function inviteTrainer(sb, clubId, trainerId) {
  return unwrap(await sb.rpc('invite_club_member', { p_club_id: clubId, p_role: 'trainer', p_user_id: trainerId, p_email: null }));
}

/** @param {any} sb @param {string} clubId @param {string} email */
export async function inviteAdmin(sb, clubId, email) {
  return unwrap(await sb.rpc('invite_club_member', { p_club_id: clubId, p_role: 'admin', p_user_id: null, p_email: email }));
}

/** @param {any} sb @param {string} clubId */
export async function askToJoin(sb, clubId) {
  return unwrap(await sb.rpc('request_to_join_club', { p_club_id: clubId }));
}

/** Accept / decline an invitation (invitee) or a request (staff). @param {any} sb @param {string} membershipId @param {boolean} accept */
export async function respondMembership(sb, membershipId, accept) {
  return unwrap(await sb.rpc('respond_club_membership', { p_membership_id: membershipId, p_accept: Boolean(accept) }));
}

/** Leave (self) or remove (staff); also withdraws an invitation or a request. @param {any} sb @param {string} membershipId */
export async function endMembership(sb, membershipId) {
  return unwrap(await sb.rpc('end_club_membership', { p_membership_id: membershipId }));
}

/** The trainer proposes to train this client in the club. @param {any} sb @param {string} linkId @param {string} clubId */
export async function proposeClub(sb, linkId, clubId) {
  return unwrap(await sb.rpc('attach_link_to_club', { p_link_id: linkId, p_club_id: clubId }));
}

/** The client answers. @param {any} sb @param {string} linkId @param {boolean} accept */
export async function answerClub(sb, linkId, accept) {
  return unwrap(await sb.rpc('respond_club_link', { p_link_id: linkId, p_accept: Boolean(accept) }));
}

/** Out of the club; the trainer stays. @param {any} sb @param {string} linkId */
export async function leaveClubLink(sb, linkId) {
  return unwrap(await sb.rpc('detach_link_from_club', { p_link_id: linkId }));
}

/** The club side of my active links: club and proposal. @param {any} sb @param {'trainer' | 'client'} side */
export async function listMyLinkClubs(sb, side) {
  const uid = await me(sb);
  return unwrap(await sb.from('trainer_clients')
    .select('id, trainer_id, client_id, club_id, club_proposed_id, status, trainer:profiles!trainer_clients_trainer_id_fkey(full_name)')
    .eq(side === 'trainer' ? 'trainer_id' : 'client_id', uid).eq('status', 'active')) || [];
}

/** Names of clubs I can see (verified, or mine). @param {any} sb @param {string[]} ids */
export async function clubNames(sb, ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!list.length) return {};
  const rows = unwrap(await sb.from('clubs').select('id, name').in('id', list)) || [];
  return Object.fromEntries(rows.map((/** @type {any} */ r) => [r.id, r.name]));
}

/** DBA-M19-3: the club cash desk marks payment (the same RPC as the trainer). @param {any} sb @param {string} packageId @param {boolean} paid */
export async function setClubPackagePaid(sb, packageId, paid) {
  return unwrap(await sb.rpc('set_package_paid', { p_id: packageId, p_paid: Boolean(paid) }));
}

/** DBA-M19-3: the club's reminder defaults. @param {any} sb @param {string} clubId @param {{ day_before: boolean, hour_before: boolean, email: boolean }} d */
export async function setClubReminderDefaults(sb, clubId, d) {
  return unwrap(await sb.rpc('set_club_reminder_defaults', {
    p_club_id: clubId, p_day_before: Boolean(d.day_before), p_hour_before: Boolean(d.hour_before), p_email: Boolean(d.email),
  }));
}

/** DBA-M19-3: the reminder defaults of the clubs I train in. @param {any} sb */
export async function listClubReminderDefaults(sb) {
  return unwrap(await sb.from('club_reminder_defaults').select('club_id, day_before, hour_before, email')) || [];
}

// ------------------------------------------------------------------ pure

/** @param {string | null | undefined} iso */
export function clubDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** A friendly Russian message for a club RPC error. @param {any} err */
export function clubErrorMessage(err) {
  const m = String(err?.message || err || '');
  const code = String(err?.code || '');
  if (/no club account with this e-mail/.test(m)) return 'Нет аккаунта клуба с таким e-mail. Администратор сначала регистрируется в DBA как «Клуб».';
  if (/only a verified trainer can be invited/.test(m)) return 'Пригласить можно только подтверждённого тренера.';
  if (/already a member, invited or asking to join/.test(m) || code === '23505') return 'Этот человек уже в клубе, приглашён или ждёт ответа на заявку.';
  if (/not verified/.test(m)) return 'Клуб ещё на проверке у администратора DBA — приглашения откроются после подтверждения.';
  if (/only the club owner invites admins/.test(m)) return 'Администратора приглашает только владелец клуба.';
  if (/only a verified trainer can ask/.test(m)) return 'Попроситься в клуб может только подтверждённый тренер.';
  if (/already trains in a club/.test(m)) return 'Клиент уже тренируется в клубе.';
  if (/no longer valid/.test(m)) return 'Предложение больше не действует: тренер уже не в этом клубе.';
  if (/the owner cannot leave/.test(m)) return 'Владелец не может выйти из своего клуба.';
  if (code === '42501') return 'Недостаточно прав для этого действия.';
  return m || 'Не удалось выполнить действие';
}

const ROLE = /** @type {Record<string, string>} */ ({ owner: 'владелец', admin: 'администратор', trainer: 'тренер', client: 'клиент' });

/**
 * Invitations, requests and clubs of the signed-in trainer or club account (outside their own club screen).
 * @param {Array<{ id: string, role: string, status: string, club?: { name?: string, city?: string | null } | null }>} memberships
 * @param {{ busyId?: string }} [ui]
 */
export function myClubsHtml(memberships, ui = {}) {
  const rows = (memberships || []).filter((m) => ['invited', 'requested', 'active'].includes(m.status) && m.role !== 'owner');
  if (!rows.length) return '';
  const busy = (/** @type {string} */ id) => (ui.busyId === id ? ' disabled' : '');
  const item = (/** @type {any} */ m) => {
    const name = `<b>${esc(m.club?.name || 'Клуб')}</b>${m.club?.city ? ` <span class="mut">· ${esc(m.club.city)}</span>` : ''}`;
    if (m.status === 'invited') {
      return `<li data-my-club="${esc(m.id)}">${name} — приглашает вас ${m.role === 'admin' ? 'администратором' : 'тренером'}
 <span class="row"><button type="button" class="pri" data-club-answer="${esc(m.id)}" data-club-accept="true"${busy(m.id)}>Принять</button>
 <button type="button" data-club-answer="${esc(m.id)}" data-club-accept="false"${busy(m.id)}>Отклонить</button></span></li>`;
    }
    if (m.status === 'requested') return `<li data-my-club="${esc(m.id)}">${name} — заявка отправлена, ждём ответа клуба <button type="button" data-club-leave="${esc(m.id)}"${busy(m.id)}>Отозвать</button></li>`;
    return `<li data-my-club="${esc(m.id)}">${name} — вы ${esc(ROLE[m.role] || m.role)} клуба <button type="button" data-club-leave="${esc(m.id)}"${busy(m.id)}>Выйти из клуба</button></li>`;
  };
  return `<div class="card" data-my-clubs><h2>Клубы</h2><ul class="club-list">${rows.map(item).join('')}</ul>
 <p class="mut">Если вы выйдете из клуба, ваши клиенты останутся с вами.</p></div>`;
}

/**
 * The «Клуб» block on the trainer's client card.
 * @param {{ link: { id: string, club_id?: string | null, club_proposed_id?: string | null } | null, clubs: Array<{ id: string, name: string }>, clubNames: Record<string, string>, busy?: boolean }} p
 */
export function linkClubHtml({ link, clubs, clubNames, busy = false }) {
  if (!link) return '';
  const dis = busy ? ' disabled' : '';
  if (link.club_id) {
    return `<div class="card" data-link-club><h2>Клуб</h2><p>Клиент тренируется у вас в клубе <b>${esc(clubNames[link.club_id] || 'клуб')}</b>.</p>
 <button type="button" data-link-club-leave="${esc(link.id)}"${dis}>Убрать из клуба</button> <span class="mut">Клиент останется вашим.</span></div>`;
  }
  if (link.club_proposed_id) {
    return `<div class="card" data-link-club><h2>Клуб</h2><p>Вы предложили вести клиента в клубе <b>${esc(clubNames[link.club_proposed_id] || 'клуб')}</b> — ждём согласия клиента.</p>
 <button type="button" data-link-club-leave="${esc(link.id)}"${dis}>Отменить предложение</button></div>`;
  }
  if (!clubs.length) return '';
  const options = clubs.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  return `<div class="card" data-link-club><h2>Клуб</h2><p class="mut">Клуб увидит имя клиента и у кого он тренируется — только после согласия клиента. Анкету, вес и фото клуб не видит.</p>
 <div class="row"><select data-link-club-select aria-label="Клуб">${options}</select>
 <button type="button" class="pri" data-link-club-propose="${esc(link.id)}"${dis}>Предложить вести в клубе</button></div></div>`;
}

/**
 * The client's club notices: proposals to answer and the club they train in.
 * @param {Array<{ id: string, club_id?: string | null, club_proposed_id?: string | null, trainer?: { full_name?: string } | null }>} links
 * @param {Record<string, string>} clubNames
 * @param {{ busyId?: string }} [ui]
 */
export function clientClubHtml(links, clubNames, ui = {}) {
  const parts = (links || []).map((l) => {
    const trainer = esc(l.trainer?.full_name || 'Ваш тренер');
    const dis = ui.busyId === l.id ? ' disabled' : '';
    if (l.club_proposed_id) {
      return `<div class="card" data-client-club="${esc(l.id)}"><h2>Тренировки в клубе</h2>
 <p>${trainer} предлагает вести вас в клубе <b>${esc(clubNames[l.club_proposed_id] || 'клуб')}</b>.</p>
 <p class="mut">Клуб увидит ваше имя, фото профиля и у кого вы тренируетесь, а также пакеты и оплаты. Анкету, вес, замеры и фото прогресса клуб не видит.</p>
 <div class="row"><button type="button" class="pri" data-client-club-answer="${esc(l.id)}" data-club-accept="true"${dis}>Согласиться</button>
 <button type="button" data-client-club-answer="${esc(l.id)}" data-club-accept="false"${dis}>Отказаться</button></div></div>`;
    }
    if (l.club_id) {
      return `<div class="card" data-client-club="${esc(l.id)}"><p>Вы тренируетесь с ${trainer} в клубе <b>${esc(clubNames[l.club_id] || 'клуб')}</b>.
 <button type="button" data-client-club-leave="${esc(l.id)}"${dis}>Выйти из клуба</button></p><p class="mut">Тренер останется с вами.</p></div>`;
    }
    return '';
  });
  return parts.join('');
}

/**
 * The club directory (#/clubs) with real verified clubs.
 * @param {{ status: string, clubs: Array<{ id: string, name: string, city?: string | null, district?: string | null, description?: string | null }>, error?: string, q?: string, canAsk?: boolean, mine?: Record<string, string>, busyId?: string }} s
 */
export function clubDirectoryHtml(s) {
  const head = `<h1>Клубы</h1><div class="card"><label for="club-q">Поиск</label><input id="club-q" data-club-q value="${esc(s.q || '')}" placeholder="Название или город"></div>`;
  if (s.status === 'error') return `${head}<div class="card"><p class="auth-error" role="alert">${esc(s.error || 'Не удалось загрузить клубы')}</p></div>`;
  if (s.status !== 'ready') return `${head}<div class="card"><p class="mut">Загрузка…</p></div>`;
  const q = String(s.q || '').trim().toLowerCase();
  const list = s.clubs.filter((c) => !q || [c.name, c.city, c.district].join(' ').toLowerCase().includes(q));
  const mine = s.mine || {};
  const card = (/** @type {any} */ c) => {
    const state = mine[c.id];
    const action = !s.canAsk ? ''
      : state === 'active' ? '<span class="tag">вы в клубе</span>'
        : state === 'requested' ? '<span class="tag">заявка отправлена</span>'
          : state === 'invited' ? '<span class="tag">вас пригласили</span>'
            : `<button type="button" data-club-ask="${esc(c.id)}"${s.busyId === c.id ? ' disabled' : ''}>Попроситься тренером</button>`;
    return `<div class="card" data-club-card="${esc(c.id)}"><h3>${esc(c.name)}</h3>
 <div class="mut">${esc([c.city, c.district].filter(Boolean).join(', '))}</div>${c.description ? `<p>${esc(c.description)}</p>` : ''}${action}</div>`;
  };
  return `${head}${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : '<div class="card"><p class="mut">Клубов пока нет.</p></div>'}`;
}

/** @param {{ day_before?: boolean, hour_before?: boolean, email?: boolean } | null | undefined} d */
export function reminderDefaultsText(d) {
  if (!d || !(d.day_before || d.hour_before)) return 'выключены';
  const when = [d.day_before ? 'за день' : '', d.hour_before ? 'за час' : ''].filter(Boolean).join(' и ');
  return `${when}${d.email ? ', в приложении и по e-mail' : ', только в приложении'}`;
}

/**
 * DBA-M19-3 «Пакеты и оплаты» of the club: the cash desk marks payment like the trainer.
 * @param {Array<{ id: string, client_name?: string, trainer_name?: string, title: string, sessions_total: number, sessions_used: number, ends_on?: string | null, paid_at?: string | null, paid_by_name?: string | null }>} packages
 * @param {{ busyId?: string }} [ui]
 */
export function clubPackagesHtml(packages, ui = {}) {
  const list = packages || [];
  const unpaid = list.filter((p) => !p.paid_at).length;
  const row = (/** @type {any} */ p) => {
    const dis = ui.busyId === p.id ? ' disabled' : '';
    const left = Math.max(0, Number(p.sessions_total) - Number(p.sessions_used));
    const paid = p.paid_at
      ? `<span class="tag">оплачен</span> <span class="mut">${esc(clubDay(p.paid_at))}${p.paid_by_name ? ` · ${esc(p.paid_by_name)}` : ''}</span> <button type="button" data-club-paid="${esc(p.id)}" data-club-paid-value="false"${dis}>Снять отметку</button>`
      : `<span class="tag" data-club-unpaid>не оплачен</span> <button type="button" class="pri" data-club-paid="${esc(p.id)}" data-club-paid-value="true"${dis}>Отметить оплату</button>`;
    return `<tr data-club-package="${esc(p.id)}"><td>${esc(p.client_name || 'Клиент')}<div class="mut">${esc(p.trainer_name || '')}</div></td>
 <td>${esc(p.title)}<div class="mut">осталось ${left} из ${esc(p.sessions_total)}${p.ends_on ? ` · до ${esc(clubDay(p.ends_on))}` : ''}</div></td><td>${paid}</td></tr>`;
  };
  return `<div class="card" data-club-packages><h2>Пакеты и оплаты <span class="tag">${list.length}</span>${unpaid ? ` <span class="tag" data-club-unpaid-count>не оплачено: ${unpaid}</span>` : ''}</h2>
 ${list.length ? `<table class="club-table"><thead><tr><th>Клиент</th><th>Пакет</th><th>Оплата</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>` : '<p class="mut">Активных пакетов у клиентов клуба нет. Пакет создаёт тренер в карточке клиента.</p>'}
 <p class="mut">Касса клуба отмечает оплату наравне с тренером. Сам пакет (занятия, сроки) ведёт тренер.</p></div>`;
}

/**
 * DBA-M19-3 «Напоминания клиентам клуба»: defaults for trainers without own settings.
 * @param {{ day_before: boolean, hour_before: boolean, email: boolean } | null | undefined} d
 * @param {{ busy?: boolean }} [ui]
 */
export function clubRemindersHtml(d, ui = {}) {
  const box = (/** @type {string} */ key, /** @type {string} */ label, /** @type {boolean} */ on) => `<label class="row"><input type="checkbox" data-club-rem="${key}"${on ? ' checked' : ''}> ${label}</label>`;
  return `<div class="card" data-club-reminders><h2>Напоминания клиентам клуба</h2>
 <p class="mut">Сейчас: ${esc(reminderDefaultsText(d))}. Действуют для клиентов клуба, пока тренер не выбрал свои настройки.</p>
 ${box('day', 'За день до тренировки', d ? d.day_before : true)}${box('hour', 'За час (если указано время)', d ? d.hour_before : true)}${box('email', 'Дублировать по e-mail', d ? d.email : true)}
 <button type="button" data-club-rem-save${ui.busy ? ' disabled' : ''}>Сохранить</button></div>`;
}

/**
 * DBA-M19-3: on the trainer's reminder settings — which club defaults apply while the trainer has none.
 * @param {Array<{ club_id: string, day_before: boolean, hour_before: boolean, email: boolean }>} defaults
 * @param {Record<string, string>} names
 */
export function clubDefaultsNoteHtml(defaults, names) {
  const list = (defaults || []).filter((d) => d.day_before || d.hour_before);
  if (!list.length) return '';
  return `<div class="card" data-club-defaults-note><p>Пока вы не сохранили свои настройки, клиентам клуба приходят напоминания клуба:</p>
 <ul>${list.map((d) => `<li><b>${esc(names[d.club_id] || 'Клуб')}</b> — ${esc(reminderDefaultsText(d))}</li>`).join('')}</ul>
 <p class="mut">Ваши настройки, как только вы их сохраните, действуют для всех ваших клиентов.</p></div>`;
}

/**
 * «Мой клуб» for a club account.
 * @param {{ status: string, error?: string, memberships: Array<any>, overview?: any, clubId?: string,
 *   search?: { q: string, status: string, results: Array<{ id: string, full_name: string }> }, busyId?: string, adminEmail?: string }} s
 */
export function clubCabinetHtml(s) {
  if (s.status === 'error') return `<div class="card"><h1>Мой клуб</h1><p class="auth-error" role="alert">${esc(s.error || 'Не удалось загрузить клуб')}</p></div>`;
  if (s.status !== 'ready') return '<div class="card"><h1>Мой клуб</h1><p class="mut">Загрузка…</p></div>';
  const staff = (s.memberships || []).filter((m) => m.status === 'active' && ['owner', 'admin'].includes(m.role));
  const invites = myClubsHtml((s.memberships || []).filter((m) => m.status === 'invited'), { busyId: s.busyId });
  if (!staff.length) {
    return `<h1>Мой клуб</h1>${invites}<div class="card" data-club-register><h2>Регистрация клуба</h2>
 <p class="mut">После регистрации клуб проверит администратор DBA. До подтверждения клуб не виден в каталоге и не приглашает тренеров.</p>
 <label for="club-name">Название</label><input id="club-name" data-club-field="name" maxlength="120">
 <label for="club-city">Город</label><input id="club-city" data-club-field="city" maxlength="80">
 <label for="club-district">Район</label><input id="club-district" data-club-field="district" maxlength="80">
 <label for="club-email">E-mail для связи</label><input id="club-email" data-club-field="contact_email" type="email">
 <label for="club-phone">Телефон</label><input id="club-phone" data-club-field="contact_phone" maxlength="32">
 <button type="button" class="pri" data-club-register-submit${s.busyId === 'register' ? ' disabled' : ''}>Зарегистрировать клуб</button></div>`;
  }
  const ov = s.overview;
  if (!ov) return '<div class="card"><h1>Мой клуб</h1><p class="mut">Загрузка…</p></div>';
  const club = ov.club || {};
  const owner = ov.my_role === 'owner';
  const verified = Boolean(club.verified_at);
  const busy = (/** @type {string} */ id) => (s.busyId === id ? ' disabled' : '');
  const picker = staff.length > 1 ? `<p class="row"><label for="club-pick">Клуб</label><select id="club-pick" data-club-pick>${staff.map((m) => `<option value="${esc(m.club_id)}"${m.club_id === s.clubId ? ' selected' : ''}>${esc(m.club?.name || 'Клуб')}</option>`).join('')}</select></p>` : '';
  const members = /** @type {any[]} */ (ov.members || []);
  const person = (/** @type {any} */ m) => `<b>${esc(m.full_name || 'Без имени')}</b>`;
  const trainers = members.filter((m) => m.role === 'trainer');
  const activeT = trainers.filter((m) => m.status === 'active');
  const invitedT = trainers.filter((m) => m.status === 'invited');
  const askingT = trainers.filter((m) => m.status === 'requested');
  const admins = members.filter((m) => m.role === 'admin' && ['active', 'invited'].includes(m.status));
  const li = (/** @type {any} */ m, /** @type {string} */ extra) => `<li data-club-member="${esc(m.membership_id)}">${person(m)} ${extra}</li>`;
  const ul = (/** @type {string[]} */ items, /** @type {string} */ empty) => (items.length ? `<ul class="club-list">${items.join('')}</ul>` : `<p class="mut">${empty}</p>`);
  const trainersCard = `<div class="card" data-club-trainers><h2>Тренеры <span class="tag">${activeT.length}</span></h2>
 ${ul(activeT.map((m) => li(m, `<span class="mut">в клубе с ${esc(clubDay(m.joined_at))}</span> <button type="button" data-club-remove="${esc(m.membership_id)}"${busy(m.membership_id)}>Исключить</button>`)), 'Пока нет тренеров.')}
 ${askingT.length ? `<h3>Просятся в клуб</h3>${ul(askingT.map((m) => li(m, `<button type="button" class="pri" data-club-answer="${esc(m.membership_id)}" data-club-accept="true"${busy(m.membership_id)}>Принять</button> <button type="button" data-club-answer="${esc(m.membership_id)}" data-club-accept="false"${busy(m.membership_id)}>Отклонить</button>`)), '')}` : ''}
 ${invitedT.length ? `<h3>Приглашены</h3>${ul(invitedT.map((m) => li(m, `<span class="mut">ждём ответа</span> <button type="button" data-club-remove="${esc(m.membership_id)}"${busy(m.membership_id)}>Отозвать</button>`)), '')}` : ''}
 <p class="mut">Тренер, который уходит из клуба, забирает своих клиентов с собой.</p></div>`;
  const search = s.search || { q: '', status: 'idle', results: [] };
  const taken = new Set(members.filter((m) => ['active', 'invited', 'requested'].includes(m.status)).map((m) => m.user_id));
  const results = search.results.filter((r) => !taken.has(r.id));
  const inviteCard = `<div class="card" data-club-invite><h2>Пригласить тренера</h2>
 ${verified ? `<label for="club-trainer-q">Имя тренера</label><input id="club-trainer-q" data-club-trainer-q value="${esc(search.q)}" placeholder="Минимум 2 буквы">
 ${search.status === 'loading' ? '<p class="mut">Ищем…</p>' : search.q.trim().length >= 2 ? ul(results.map((r) => `<li data-club-found="${esc(r.id)}"><b>${esc(r.full_name || 'Без имени')}</b> <button type="button" class="pri" data-club-invite-trainer="${esc(r.id)}"${busy(r.id)}>Пригласить</button></li>`), 'Подтверждённых тренеров с таким именем нет.') : ''}
 <p class="mut">В списке — только тренеры, подтверждённые администратором DBA. Тренер увидит приглашение у себя и примет его.</p>`
    : '<p class="mut">Приглашения откроются после подтверждения клуба.</p>'}</div>`;
  const adminsCard = `<div class="card" data-club-admins><h2>Администраторы</h2>
 ${ul(admins.map((m) => li(m, m.status === 'invited' ? `<span class="mut">приглашён</span>${owner ? ` <button type="button" data-club-remove="${esc(m.membership_id)}"${busy(m.membership_id)}>Отозвать</button>` : ''}` : (owner ? `<button type="button" data-club-remove="${esc(m.membership_id)}"${busy(m.membership_id)}>Исключить</button>` : ''))), 'Администраторов нет.')}
 ${owner && verified ? `<label for="club-admin-email">E-mail аккаунта клуба</label><input id="club-admin-email" data-club-admin-email type="email" value="${esc(s.adminEmail || '')}">
 <button type="button" data-club-invite-admin${busy('admin')}>Пригласить администратора</button>
 <p class="mut">Администратор (менеджер, ресепшн) регистрируется в DBA как «Клуб». Он приглашает тренеров и отмечает оплаты; данные о здоровье и прогрессе клиентов не видит.</p>` : ''}</div>`;
  const clients = /** @type {any[]} */ (ov.clients || []);
  const clientsCard = `<div class="card" data-club-clients><h2>Клиенты клуба <span class="tag">${clients.length}</span></h2>
 ${clients.length ? `<table class="club-table"><thead><tr><th>Клиент</th><th>Тренер</th><th>С</th><th></th></tr></thead><tbody>${clients.map((c) => `<tr data-club-client="${esc(c.link_id)}"><td>${esc(c.client_name || 'Клиент')}</td><td>${esc(c.trainer_name || '')}</td><td>${esc(clubDay(c.started_at))}</td><td><button type="button" data-club-detach="${esc(c.link_id)}"${busy(c.link_id)}>Убрать из клуба</button></td></tr>`).join('')}</tbody></table>` : '<p class="mut">Клиентов пока нет. Тренер клуба предлагает клиенту тренироваться в клубе, клиент соглашается — и он появляется здесь.</p>'}
 ${ov.pending_proposals ? `<p class="mut" data-club-proposals>Ждут согласия клиента: ${esc(ov.pending_proposals)}</p>` : ''}
 <p class="mut">Клуб видит имя клиента и его тренера. Анкету, вес, замеры и фото клуб не видит.</p></div>`;
  return `<h1>Клуб · ${esc(club.name || '')}</h1>${picker}
<div class="card"><p>${esc([club.city, club.district].filter(Boolean).join(', '))} · вы ${esc(ROLE[ov.my_role] || ov.my_role)}
 ${verified ? `<span class="tag" data-club-verified>подтверждён</span>` : '<span class="tag" data-club-pending>на проверке</span>'}</p>
 ${verified ? '' : '<p class="mut">Клуб проверяет администратор DBA. До подтверждения клуб не виден в каталоге и не приглашает тренеров.</p>'}</div>
${invites}<div class="grid">${trainersCard}${inviteCard}</div>${clientsCard}${Array.isArray(ov.packages) ? clubPackagesHtml(ov.packages, { busyId: s.busyId }) : ''}
${'reminder_defaults' in ov ? clubRemindersHtml(ov.reminder_defaults, { busy: s.busyId === 'reminders' }) : ''}${adminsCard}`;
}
