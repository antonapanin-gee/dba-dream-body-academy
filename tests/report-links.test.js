// Раунд 4, этап 2, пункт 6 (дополнение DBA-M18): «Ссылка на отчёт» — calls and pure views.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linkSections, sectionsFromList, createReportLink, listReportLinks, revokeReportLink, getSharedReport,
  reportLinkUrl, tokenFromHash, linkState, viewsText, reportLinkErrorMessage, reportLinkFormHtml, reportLinksHtml,
} from '../js/supabase/report-links.js';
import { reportExportsHtml } from '../js/supabase/progress-report.js';

const TOKEN = 'abcDEF012345_-abcDEF012345_-abcDEF012345_-x';
const rpcSb = (result, calls = []) => ({ rpc: async (name, args) => { calls.push([name, args]); return result; } });

test('linkSections: summary always, photos never, report order', () => {
  assert.deepEqual(linkSections({ summary: false, weight: true, exercises: false, weeks: true, photos: true, package: true }),
    ['summary', 'weight', 'weeks', 'package']);
  assert.deepEqual(linkSections(null), ['summary']);
  assert.deepEqual(sectionsFromList(['summary', 'exercises']), { summary: true, weight: false, exercises: true, weeks: false, photos: false, package: false });
});

test('createReportLink sends the client, period, sections without photos and the days', async () => {
  const calls = [];
  const r = await createReportLink(rpcSb({ data: { id: 'l1', token: TOKEN, expires_at: '2027-01-04T10:00:00Z' }, error: null }, calls),
    { clientId: 'k1', from: '2026-11-24', to: '2026-12-21', sections: { weight: true, photos: true }, days: 30 });
  assert.equal(r.token, TOKEN);
  assert.deepEqual(calls, [['create_report_link', { p_client_id: 'k1', p_from: '2026-11-24', p_to: '2026-12-21', p_sections: ['summary', 'weight'], p_days: 30 }]]);
  const c2 = [];
  await createReportLink(rpcSb({ data: {}, error: null }, c2), { clientId: 'k1', from: 'a', to: 'b', sections: {} });
  assert.equal(c2[0][1].p_days, 14, '14 days by default');
});

test('listReportLinks reads the safe columns only; null before the migration', async () => {
  let selected = '';
  const q = { select(cols) { selected = cols; return q; }, eq() { return q; }, order() { return q; }, limit() { return Promise.resolve({ data: [{ id: 'l1' }], error: null }); } };
  const rows = await listReportLinks({ from: () => q }, 'k1');
  assert.deepEqual(rows, [{ id: 'l1' }]);
  assert.doesNotMatch(selected, /token|snapshot/);
  const q2 = { select() { return q2; }, eq() { return q2; }, order() { return q2; }, limit() { return Promise.resolve({ data: null, error: { code: 'PGRST205', message: 'no table' } }); } };
  assert.equal(await listReportLinks({ from: () => q2 }, 'k1'), null);
});

test('revoke and shared report call their RPCs', async () => {
  const calls = [];
  await revokeReportLink(rpcSb({ data: '2026-12-21T10:00:00Z', error: null }, calls), 'l1');
  await getSharedReport(rpcSb({ data: { report: {} }, error: null }, calls), TOKEN);
  assert.deepEqual(calls, [['revoke_report_link', { p_id: 'l1' }], ['get_shared_report', { p_token: TOKEN }]]);
  await assert.rejects(getSharedReport(rpcSb({ data: null, error: { code: 'P0002', message: 'ссылка недействительна' } }), TOKEN));
});

test('reportLinkUrl puts the token in the fragment next to index.html; tokenFromHash reads it back', () => {
  const u = reportLinkUrl('https://dba.geepix.art/?x=1#/client/report', TOKEN);
  assert.equal(u, `https://dba.geepix.art/report.html#t=${TOKEN}`);
  assert.equal(reportLinkUrl('https://example.org/app/index.html#/client/report', TOKEN), `https://example.org/app/report.html#t=${TOKEN}`);
  assert.equal(tokenFromHash(`#t=${TOKEN}`), TOKEN);
  assert.equal(tokenFromHash('#t=short'), '');
  assert.equal(tokenFromHash(''), '');
  assert.equal(tokenFromHash(`#access_token=${TOKEN}`), '', 'an auth fragment is not a report token');
});

test('linkState and viewsText', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  assert.equal(linkState({ expires_at: '2026-12-22T00:00:00Z', revoked_at: null }, now), 'active');
  assert.equal(linkState({ expires_at: '2026-12-20T00:00:00Z', revoked_at: null }, now), 'expired');
  assert.equal(linkState({ expires_at: '2026-12-22T00:00:00Z', revoked_at: '2026-12-21T10:00:00Z' }, now), 'revoked');
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22].map(viewsText), ['0 открытий', '1 открытие', '2 открытия', '5 открытий', '11 открытий', '21 открытие', '22 открытия']);
});

test('reportLinkErrorMessage: one text for an invalid link, the limit, not the client', () => {
  assert.match(reportLinkErrorMessage({ code: 'P0002' }), /недействительна/);
  // unwrap() keeps the PostgREST error in cause
  assert.match(reportLinkErrorMessage(Object.assign(new Error('ссылка недействительна'), { cause: { code: 'P0002' } })), /недействительна/);
  assert.match(reportLinkErrorMessage(Object.assign(new Error('x'), { cause: { code: '42501' } })), /только сам клиент/);
  assert.match(reportLinkErrorMessage({ code: '42501' }), /только сам клиент/);
  assert.match(reportLinkErrorMessage({ code: '22023', message: 'at most 20 links in force' }), /20 ссылок/);
});

test('reportLinkFormHtml: days, disabled until the report is ready, the made link with copy and share', () => {
  const idle = reportLinkFormHtml({ days: 14, ready: false });
  assert.match(idle, /<option value="14" selected>14 дней/);
  assert.match(idle, /data-report-link-create disabled/);
  assert.match(idle, /Фото «до \/ после» по ссылке не показываются никогда/);
  const made = reportLinkFormHtml({ ready: true, canShare: true, photosTicked: true,
    created: { url: `https://dba.geepix.art/report.html#t=${TOKEN}`, expires_at: '2027-01-04T10:00:00Z' } });
  assert.match(made, /data-report-link-url/);
  assert.match(made, /data-report-link-share/);
  assert.match(made, /data-report-link-photos/);
  assert.doesNotMatch(reportLinkFormHtml({ ready: true, created: { url: 'u', expires_at: '2027-01-04T10:00:00Z' } }), /data-report-link-share/);
});

test('reportLinksHtml: state tags, openings, «Отозвать» only for an active link, author note', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const rows = [
    { id: 'a', client_id: 'k', created_by: 'k', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary', 'weight'], expires_at: '2027-01-04T10:00:00Z', revoked_at: null, view_count: 3, last_viewed_at: null, created_at: '2026-12-21T10:00:00Z' },
    { id: 'b', client_id: 'k', created_by: 't', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary'], expires_at: '2026-12-01T10:00:00Z', revoked_at: null, view_count: 0, last_viewed_at: null, created_at: '2026-11-21T10:00:00Z' },
    { id: 'c', client_id: 'k', created_by: 'k', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary'], expires_at: '2027-01-04T10:00:00Z', revoked_at: '2026-12-21T11:00:00Z', view_count: 1, last_viewed_at: null, created_at: '2026-12-21T09:00:00Z' },
  ];
  const h = reportLinksHtml(rows, { now, selfId: 'k', busyId: '' });
  assert.match(h, /data-report-link-row="a" data-state="active"/);
  assert.match(h, /data-report-link-row="b" data-state="expired"/);
  assert.match(h, /data-report-link-row="c" data-state="revoked"/);
  assert.equal((h.match(/data-report-link-revoke=/g) || []).length, 1);
  assert.match(h, /3 открытия/);
  assert.match(h, /создал тренер/);
  assert.match(reportLinksHtml([rows[0]], { now, busyId: 'a' }), /disabled>Отзываем…/);
  assert.match(reportLinksHtml([]), /Ссылок на отчёт пока нет/);
});

test('the export journal marks a link', () => {
  const h = reportExportsHtml([{ generated_by_name: 'Клиент', created_at: '2026-12-21T10:00:00Z', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary'], kind: 'link' }]);
  assert.match(h, /ссылка на отчёт · период/);
});
