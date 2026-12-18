// @ts-check
// DBA-M06/M04/M08 правка 2 (owner-approved 2026-12-18): «Мои тренировки» of the
// client has two tabs — «Тренировки тренера» and «Мои тренировки» (built by the
// client) — and every workout carries its source: «от тренера» / «сам» (for the
// trainer: «создал сам»). Pure helpers; index.html renders the lists.
import { esc } from './catalogue-cards.js';

/** @typedef {'trainer' | 'own'} ClientTab */

/**
 * Source tag of a workout row / header.
 * @param {string | undefined} source 'trainer' | 'client'
 * @param {'client' | 'trainer'} viewer
 */
export function sourceTagHtml(source, viewer) {
  const own = source === 'client';
  const text = own ? (viewer === 'trainer' ? 'создал сам' : 'сам') : 'от тренера';
  return ` <span class="tag src-tag" data-source="${own ? 'client' : 'trainer'}">${text}</span>`;
}

/**
 * The opened tab: ?tab=own|trainer; by default the trainer's workouts when the
 * client has a trainer, otherwise their own.
 * @param {string} query the part after «?» in #/client?…
 * @param {boolean} hasTrainer
 * @returns {ClientTab}
 */
export function clientTab(query, hasTrainer) {
  const t = new URLSearchParams(query || '').get('tab');
  if (t === 'own' || t === 'trainer') return t;
  return hasTrainer ? 'trainer' : 'own';
}

/**
 * Upcoming / recent split by source.
 * @param {{ upcoming: any[], recent: any[] }} p
 */
export function splitBySource(p) {
  const pick = (/** @type {any[]} */ list, /** @type {boolean} */ own) => list.filter((s) => (s.source === 'client') === own);
  return {
    trainer: { upcoming: pick(p.upcoming, false), recent: pick(p.recent, false) },
    own: { upcoming: pick(p.upcoming, true), recent: pick(p.recent, true) },
  };
}

/**
 * «Выполнено за неделю: 3 (от тренера 2 · сам 1)» — the current week; the
 * statistics stay shared (г): every workout of the client counts.
 * @param {Array<{ is_current?: boolean, completed?: number | string, completed_self?: number | string }>} weeks
 */
export function weekSourceText(weeks) {
  const w = (weeks || []).find((x) => x.is_current);
  const total = Number(w?.completed) || 0;
  const self = Number(w?.completed_self) || 0;
  return `Выполнено за неделю: ${total} (от тренера ${Math.max(0, total - self)} · сам ${self})`;
}

/**
 * The two tabs (links, so the hash keeps the choice).
 * @param {ClientTab} tab @param {{ trainer: number, own: number }} counts
 */
export function clientTabsHtml(tab, counts) {
  const one = (/** @type {ClientTab} */ id, /** @type {string} */ label, /** @type {number} */ n) => `
    <a role="tab" class="client-tab" id="client-tab-${id}" href="#/client?tab=${id}" aria-selected="${tab === id}" aria-controls="client-tabpanel"${tab === id ? ' tabindex="0"' : ' tabindex="-1"'} data-client-tab="${id}">${esc(label)}${n ? ` <span class="client-tab-count">${n}</span>` : ''}</a>`;
  return `<div class="client-tabs" role="tablist" aria-label="Мои тренировки">${one('trainer', 'Тренировки тренера', counts.trainer)}${one('own', 'Мои тренировки', counts.own)}</div>`;
}
