// Shared helpers for the DBA-M05 exercise-library import (free-exercise-db, wger)
// on top of the existing seed + MoveKit catalogue. Pure functions only: no I/O,
// so the unit tests can drive every rule with small fixtures.
//
// A "candidate" is the common shape every source adapter produces:
//   { source, external_id, name_en, name_ru, groups: string[], equip: string,
//     ...source-specific fields used for rendering }
// groups = DBA-M05 muscle-group codes (primary muscles, first = main group);
// equip  = canonical equipment code used only for duplicate detection.

export { parseNames, seededExerciseNames } from '../movekit/build-migration.mjs';

/** The 15 codes of public.muscle_groups (migration 20261215090000), body order. */
export const MUSCLE_GROUPS = [
  ['neck', 'Шея'], ['traps', 'Трапеции'], ['shoulders', 'Плечи'], ['chest', 'Грудь'], ['back', 'Спина'],
  ['lower_back', 'Поясница'], ['biceps', 'Бицепс'], ['triceps', 'Трицепс'], ['forearms', 'Предплечья'],
  ['abs', 'Пресс'], ['glutes', 'Ягодицы'], ['quads', 'Квадрицепс'], ['hamstrings', 'Задняя поверхность бедра'],
  ['adductors', 'Приводящие'], ['calves', 'Икры'],
];
export const GROUP_CODES = new Set(MUSCLE_GROUPS.map(([c]) => c));

/** Licences a row may carry (SPDX ids). Anything else is not imported. */
export const LICENSES = {
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-SA-3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'CC-BY-SA-4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  Unlicense: 'https://unlicense.org/',
};

/** Maps a Creative Commons licence URL or title to an allowed SPDX id, or null. */
export function spdxFromLicense(/** @type {{url?: string, full_name?: string, short_name?: string}} */ lic) {
  const s = `${lic?.url || ''} ${lic?.full_name || ''} ${lic?.short_name || ''}`.toLowerCase();
  if (/publicdomain\/zero\/1\.0|\bcc0\b/.test(s)) return 'CC0-1.0';
  if (/licenses\/by-sa\/4\.0|by-sa[ -]4/.test(s)) return 'CC-BY-SA-4.0';
  if (/licenses\/by-sa\/3\.0|by-sa[ -]3/.test(s)) return 'CC-BY-SA-3.0';
  if (/licenses\/by\/4\.0|cc[ -]by[ -]4/.test(s)) return 'CC-BY-4.0';
  return null;
}

/**
 * Looks a source value up in a taxonomy table and throws when it is missing, so a
 * new value in a source can never be dropped or mis-mapped silently.
 * @param {Record<string, any>} dict @param {string} key @param {string} what
 */
export function lookup(dict, key, what) {
  if (!Object.prototype.hasOwnProperty.call(dict, key)) throw new Error(`no taxonomy entry for ${what} "${key}"`);
  return dict[key];
}

/** Ordered, de-duplicated group codes; throws on a code outside the dictionary. */
export function uniqueGroups(/** @type {string[]} */ codes) {
  const out = [];
  for (const c of codes) {
    if (!GROUP_CODES.has(c)) throw new Error(`unknown muscle group code "${c}"`);
    if (!out.includes(c)) out.push(c);
  }
  return out.slice(0, 5);
}

/** Picks the canonical equipment code of an exercise from several items. */
export const EQUIP_PRECEDENCE = ['barbell', 'ez_bar', 'smith', 'dumbbell', 'kettlebell', 'cable', 'machine', 'plate',
  'medicine_ball', 'band', 'suspension', 'stability_ball', 'foam_roller', 'other', 'bodyweight'];
export function pickEquipment(/** @type {(string|null)[]} */ codes) {
  const set = new Set(codes.filter(Boolean));
  for (const c of EQUIP_PRECEDENCE) if (set.has(c)) return c;
  if (set.size) throw new Error(`unknown equipment code ${[...set].join(', ')}`);
  return 'bodyweight';
}

// --- Name normalisation ------------------------------------------------------------
// Phrase rewrites run on the space-separated lower-case name before tokenising.
const PHRASES = [
  [/\bpush ?ups?\b|\bpress ?ups?\b/g, 'pushup'], [/\bsit ?ups?\b/g, 'situp'], [/\bpull ?ups?\b/g, 'pullup'],
  [/\bchin ?ups?\b/g, 'chinup'], [/\bstep ?ups?\b/g, 'stepup'], [/\bt ?bar\b/g, 'tbar'],
  [/\bstiff legged\b|\bstiff leg\b|\bsldl\b/g, 'stiffleg'], [/\bone arm(ed)?\b|\bsingle arm(ed)?\b|\bone handed\b|\bsingle handed\b/g, 'single arm'],
  [/\bone leg(ged)?\b|\bsingle leg(ged)?\b/g, 'single leg'], [/\balternating\b|\balternated\b/g, 'alternate'],
  [/\bfly(e|es|s)\b|\bflies\b/g, 'fly'], [/\bdeadlifts?\b|\bdead lifts?\b/g, 'deadlift'],
  [/\bskull ?crushers?\b|\blying triceps? extensions?\b/g, 'skullcrusher'], [/\bgood ?mornings?\b/g, 'goodmorning'],
  [/\bmedicine balls?\b|\bmed balls?\b/g, ' '], [/\b(exercise|stability|swiss|physio) balls?\b/g, ' '],
  [/\bfoam roll(er|ing)?\b/g, ' '], [/\bresistance bands?\b|\bbanded\b|\bbands\b/g, 'band'],
  [/\bcable machine\b/g, ' '], [/\bsmith machine\b/g, 'smith'], [/\be ?z ?(curl )?bar\b|\bez\b|\bsz ?bar\b/g, ' '],
  [/\bwith (a |the )?(dumbbells?|barbells?|kettlebells?)\b/g, ' '], [/\bbody ?weight\b/g, ' '],
];
// Equipment words: the equipment is a separate part of the key.
const EQUIP_WORDS = new Set(['barbell', 'barbells', 'bb', 'dumbbell', 'dumbbells', 'db', 'dbs', 'kettlebell', 'kettlebells', 'kb',
  'cable', 'cables', 'machine', 'plate', 'weighted']);
const STOP = new Set(['the', 'a', 'an', 'with', 'on', 'of', 'to', 'and', 'in', 'using', 'for', 'your', 'at', 'from', 'variation', 'exercise']);

/** English plural -> singular for one token (crude but deterministic). */
export function singular(/** @type {string} */ t) {
  if (t.length <= 3 || /(ss|us|is)$/.test(t)) return t;
  if (/sses$/.test(t)) return t.slice(0, -2);
  if (/(ch|sh|x)es$/.test(t)) return t.slice(0, -2);
  if (/ies$/.test(t)) return `${t.slice(0, -3)}y`;
  if (/s$/.test(t)) return t.slice(0, -1);
  return t;
}

/**
 * Normalised, sorted token list of an English exercise name (see plan, Phase C).
 * Equipment words are removed (equipment is its own part of the key), except
 * "band": on a barbell lift («Squat with Bands») the band is a variant, so it
 * is removed only when the exercise's equipment is the band itself.
 * @param {string} name @param {string} [equip] canonical equipment code
 */
export function nameTokens(name, equip) {
  let s = String(name).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [re, to] of PHRASES) s = s.replace(re, ` ${to} `);
  const toks = s.split(/\s+/).filter(Boolean)
    .filter((t) => !EQUIP_WORDS.has(t) && !STOP.has(t))
    .map(singular)
    .filter((t) => !EQUIP_WORDS.has(t) && !(t === 'band' && equip === 'band'));
  return [...new Set(toks)].sort();
}

/** Duplicate key: normalised name | main muscle group | equipment code. */
export const dedupeKey = (/** @type {{name_en: string, groups: string[], equip: string}} */ c) =>
  `${nameTokens(c.name_en, c.equip).join(' ')}|${c.groups[0]}|${c.equip}`;

export function jaccard(/** @type {string[]} */ a, /** @type {string[]} */ b) {
  const A = new Set(a); const B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  const union = A.size + B.size - inter;
  return union ? inter / union : 0;
}

export function levenshtein(/** @type {string} */ a, /** @type {string} */ b) {
  const m = a.length; const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Equipment codes that may be the same implement under another label. */
const equipCompatible = (a, b) => a === b || a === 'other' || b === 'other'
  || (a === 'barbell' && b === 'ez_bar') || (a === 'ez_bar' && b === 'barbell');

/** Fuzzy (tier-2) duplicate test: same main group, compatible equipment, near-same name. */
export function isFuzzyCandidate(/** @type {any} */ a, /** @type {any} */ b) {
  if (a.groups[0] !== b.groups[0] || !equipCompatible(a.equip, b.equip)) return false;
  const ta = nameTokens(a.name_en, a.equip); const tb = nameTokens(b.name_en, b.equip);
  if (!ta.length || !tb.length) return false;
  const j = jaccard(ta, tb);
  if (j >= 0.75) return true;
  if (j >= 0.6 && Math.abs(ta.length - tb.length) <= 1) return true;
  return levenshtein(ta.join(' '), tb.join(' ')) <= 2;
}

export const ref = (/** @type {{source: string, external_id: string}} */ c) => `${c.source}:${c.external_id}`;

/**
 * Parses dedupe-decisions.txt. One decision per line:
 *   merge <source:id> = <source:id>   the first is dropped as a duplicate of the second
 *   keep  <source:id> | <source:id>   a fuzzy pair that is two different exercises
 * "#" starts a comment; text after a second "#" on a line is a note.
 */
export function parseDecisions(/** @type {string} */ text) {
  /** @type {Map<string, string>} */ const merge = new Map();
  /** @type {Set<string>} */ const keep = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    let m = line.match(/^merge\s+(\S+)\s*=\s*(\S+)$/);
    if (m) {
      if (merge.has(m[1])) throw new Error(`duplicate merge decision for ${m[1]}`);
      merge.set(m[1], m[2]);
      continue;
    }
    m = line.match(/^keep\s+(\S+)\s*\|\s*(\S+)$/);
    if (m) { keep.add(pairKey(m[1], m[2])); continue; }
    throw new Error(`bad decision line: ${raw}`);
  }
  return { merge, keep };
}
export const pairKey = (/** @type {string} */ a, /** @type {string} */ b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Removes duplicates from the new candidates against the existing catalogue and
 * against each other, in precedence order (existing first, then candidates in the
 * order given). Tier 1 (exact key) merges automatically; tier 2 (fuzzy) needs a
 * decision; tier 3 (same Russian name) needs a merge decision or a new name.
 * @param {any[]} existing   rows already in the catalogue (never dropped)
 * @param {any[]} candidates new rows, highest precedence first
 * @param {{merge: Map<string,string>, keep: Set<string>}} decisions
 */
export function dedupe(existing, candidates, decisions) {
  const kept = [];
  const dropped = [];
  const undecided = [];
  const clashes = [];
  /** @type {Map<string, any>} */ const byKey = new Map();
  /** @type {Map<string, any>} */ const byRu = new Map();
  /** @type {Map<string, any[]>} */ const byGroup = new Map();
  /** @type {Map<string, any>} */ const byRef = new Map();
  const add = (/** @type {any} */ c) => {
    const k = dedupeKey(c);
    if (!byKey.has(k)) byKey.set(k, c);
    if (c.name_ru) byRu.set(c.name_ru.toLowerCase(), c);
    const list = byGroup.get(c.groups[0]) || [];
    list.push(c);
    byGroup.set(c.groups[0], list);
    byRef.set(ref(c), c);
  };
  existing.forEach(add);
  for (const c of candidates) {
    const r = ref(c);
    const forced = decisions.merge.get(r);
    if (forced) {
      const winner = byRef.get(forced);
      if (!winner) throw new Error(`merge decision ${r} = ${forced}: winner is not an earlier kept row`);
      dropped.push({ tier: 'decision', row: c, winner });
      continue;
    }
    const exact = byKey.get(dedupeKey(c));
    if (exact) { dropped.push({ tier: 'exact', row: c, winner: exact }); continue; }
    for (const o of byGroup.get(c.groups[0]) || []) {
      if (isFuzzyCandidate(c, o) && !decisions.keep.has(pairKey(r, ref(o)))) undecided.push({ row: c, other: o });
    }
    const ru = c.name_ru ? byRu.get(c.name_ru.toLowerCase()) : undefined;
    if (ru) clashes.push({ row: c, other: ru });
    kept.push(c);
    add(c);
  }
  return { kept, dropped, undecided, clashes };
}

// --- SQL rendering -------------------------------------------------------------------
/** @param {unknown} v */
export const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
/** @param {string} s @param {number} max */
export const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
export const sqlArray = (/** @type {string[]} */ a) => `array[${a.map(q).join(', ')}]::text[]`;

const COLS = ['external_id', 'name', 'name_en', 'muscle_groups', 'equipment', 'description', 'source_url', 'license', 'license_url', 'attribution'];

/**
 * Renders an idempotent catalogue import for one source: upsert by
 * (source, external_id), only rows of that source are ever updated (and only
 * when a value differs, so a re-run leaves updated_at alone), and a row whose
 * name already belongs to another global exercise is skipped.
 * @param {string} source @param {string} header SQL comment block @param {any[]} rows
 */
export function renderImportSql(source, header, rows) {
  const values = rows.map((r) => `  (${[q(r.external_id), q(r.name), q(r.name_en), sqlArray(r.muscle_groups), q(r.equipment),
    q(r.description), q(r.source_url), q(r.license), q(r.license_url), q(r.attribution)].join(', ')})`);
  return `${header}
with src (${COLS.join(', ')}) as (values
${values.join(',\n')}
)
insert into public.exercises
  (owner_id, source, ${COLS.join(', ')})
select null, ${q(source)}, ${COLS.map((c) => `s.${c}`).join(', ')}
from src s
where not exists (
  select 1 from public.exercises e
  where e.owner_id is null and lower(e.name) = lower(s.name)
    and (e.source is distinct from ${q(source)} or e.external_id <> s.external_id)
)
on conflict (source, external_id) do update set
  name = excluded.name, name_en = excluded.name_en, muscle_groups = excluded.muscle_groups,
  equipment = excluded.equipment, description = excluded.description, source_url = excluded.source_url,
  license = excluded.license, license_url = excluded.license_url, attribution = excluded.attribution
where public.exercises.source = ${q(source)} and public.exercises.owner_id is null
  and (public.exercises.name, public.exercises.name_en, public.exercises.muscle_groups, public.exercises.equipment,
       public.exercises.description, public.exercises.source_url, public.exercises.license, public.exercises.license_url,
       public.exercises.attribution)
      is distinct from
      (excluded.name, excluded.name_en, excluded.muscle_groups, excluded.equipment, excluded.description,
       excluded.source_url, excluded.license, excluded.license_url, excluded.attribution);
`;
}

// --- Russian-name checks ---------------------------------------------------------------
/** Latin tokens allowed inside a Russian exercise name. */
export const LATIN_OK = /^(TRX|EZ|SZ|V|T|W|Y|L|X|Z|I|B|A|J|U|Т|Jefferson|Zercher|Tabata|AMRAP|Pallof|Copenhagen|Turkish|Bulgarian|Arnold|Smith|Hindu|Superman|JM|RKC|Bosu|BOSU|Hack)$/;

/** Problems of one Russian name: empty, too long, not Cyrillic, unexpected Latin. */
export function ruNameProblems(/** @type {string} */ ru) {
  const p = [];
  if (!ru) return ['missing'];
  if (ru.length > 120) p.push('longer than 120');
  if (!/[А-Яа-яЁё]/.test(ru)) p.push('no Cyrillic');
  const latin = ru.match(/[A-Za-z]+/g) || [];
  const bad = latin.filter((w) => !LATIN_OK.test(w));
  if (bad.length) p.push(`Latin: ${bad.join(' ')}`);
  return p;
}

/** Deterministic sample: every n-th row by a stable hash, at least min rows. */
export function spotSample(/** @type {any[]} */ rows, /** @type {number} */ share, /** @type {number} */ min) {
  const h = (/** @type {string} */ s) => { let x = 2166136261; for (const ch of s) { x ^= ch.codePointAt(0) || 0; x = Math.imul(x, 16777619) >>> 0; } return x; };
  const sorted = [...rows].sort((a, b) => h(ref(a)) - h(ref(b)) || ref(a).localeCompare(ref(b)));
  return sorted.slice(0, Math.min(rows.length, Math.max(min, Math.ceil(rows.length * share))))
    .sort((a, b) => ref(a).localeCompare(ref(b)));
}
