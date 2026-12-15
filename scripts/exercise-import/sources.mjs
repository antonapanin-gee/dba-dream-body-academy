// Source adapters for the DBA-M05 exercise-library import. Each adapter turns a
// source's records into the common candidate shape of lib.mjs, plus the fields
// needed to render its migration rows. No I/O here.
import { buildRows as buildMovekitRows } from '../movekit/build-migration.mjs';
import { LICENSES, clip, lookup, pickEquipment, ruNameProblems, spdxFromLicense, uniqueGroups } from './lib.mjs';

export const FEDB = 'free-exercise-db';
export const WGER = 'wger';

/**
 * The existing catalogue (18 seeded + 679 MoveKit rows) as candidates, from the
 * pinned MoveKit dataset. The 18 MoveKit records that duplicate a seeded row
 * stand for that seed row (source "seed", external_id = MoveKit id).
 * @param {any[]} records MoveKit exercises @param {Map<string,string>} names
 * @param {any} tax scripts/movekit/taxonomy-ru.json @param {Set<string>} seeded
 * @param {Record<string, string|null>} equipCodes equipment-codes.json "movekit"
 */
export function movekitExisting(records, names, tax, seeded, equipCodes) {
  const { rows, skipped } = buildMovekitRows(records, names, tax, seeded);
  const rowById = new Map(rows.map((r) => [r.external_id, r]));
  const seedById = new Map(skipped.map((s) => [s.id, s]));
  return [...records].sort((a, b) => Number(a.id) - Number(b.id)).map((ex) => {
    const seed = seedById.get(ex.id);
    return {
      source: seed ? 'seed' : 'movekit',
      external_id: ex.id,
      name_en: ex.name,
      name_ru: seed ? seed.name : rowById.get(ex.id)?.name,
      groups: uniqueGroups(ex.primaryMuscles.map((m) => lookup(tax.muscleCodes, m, 'MoveKit muscle'))),
      equip: pickEquipment(ex.equipment.map((e) => lookup(equipCodes, e, 'MoveKit equipment'))),
    };
  });
}

/**
 * free-exercise-db records as candidates. Only data fields are read; the
 * images field is never touched.
 * @param {any[]} records @param {Map<string,string>} names @param {any} tax
 * @param {Record<string, string|null>} equipCodes @param {string} commit
 */
export function fedbCandidates(records, names, tax, equipCodes, commit) {
  return [...records].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((ex) => {
    const equipKey = ex.equipment ?? 'body only';
    const primary = ex.primaryMuscles.map((m) => lookup(tax.muscles, m, 'free-exercise-db muscle'));
    const secondary = (ex.secondaryMuscles || []).map((m) => lookup(tax.muscles, m, 'free-exercise-db muscle'));
    const parts = [
      `Основные мышцы: ${primary.join(', ')}.`,
      secondary.length ? `Вспомогательные: ${secondary.join(', ')}.` : '',
      `Тип: ${lookup(tax.categories, ex.category, 'free-exercise-db category')}.`,
      ex.mechanic ? `Механика: ${lookup(tax.mechanics, ex.mechanic, 'free-exercise-db mechanic')}.` : '',
      ex.force ? `Усилие: ${lookup(tax.forces, ex.force, 'free-exercise-db force')}.` : '',
      `Уровень: ${lookup(tax.levels, ex.level, 'free-exercise-db level')}.`,
      'Данные: free-exercise-db (github.com/yuhonas/free-exercise-db), общественное достояние (Unlicense).',
    ];
    return {
      source: FEDB,
      external_id: ex.id,
      name_en: ex.name,
      name_ru: names.get(ex.name) || '',
      groups: uniqueGroups(ex.primaryMuscles.map((m) => lookup(tax.muscleCodes, m, 'free-exercise-db muscle'))),
      equip: pickEquipment([lookup(equipCodes, equipKey, 'free-exercise-db equipment')]),
      equipment: lookup(tax.equipment, equipKey, 'free-exercise-db equipment'),
      category: ex.category,
      description: parts.filter(Boolean).join(' '),
      source_url: `https://github.com/yuhonas/free-exercise-db/blob/${commit}/exercises/${encodeURIComponent(ex.id)}.json`,
      license: 'Unlicense',
      license_url: LICENSES.Unlicense,
      attribution: 'free-exercise-db (github.com/yuhonas/free-exercise-db)',
    };
  });
}

/** Licences from least to most restrictive; a row takes the strictest of its parts. */
const LICENSE_RANK = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-3.0', 'CC-BY-SA-4.0'];
const LICENSE_LABEL = { 'CC0-1.0': 'CC0 1.0', 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-3.0': 'CC BY-SA 3.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' };

/**
 * wger snapshot records as candidates, with a reason for every record that is
 * not imported (no English name, bad name, licence, no muscle group).
 * @param {any} snapshot wger/snapshot.json @param {Map<string,string>} names
 * @param {any} tax wger/taxonomy.json @param {Record<string, string|null>} equipCodes
 */
export function wgerCandidates(snapshot, names, tax, equipCodes) {
  const spdx = (/** @type {any} */ id) => (id == null ? null : spdxFromLicense(snapshot.licenses[id] || {}));
  /** @type {any[]} */ const candidates = [];
  /** @type {{id: number, name: string, reason: string}[]} */ const filtered = [];
  /** @type {{id: number, name: string, category: string}[]} */ const unmapped = [];
  for (const ex of [...snapshot.exercises].sort((a, b) => a.id - b.id)) {
    const en = ex.translations?.en;
    const name = en?.name?.replace(/\s+/g, ' ').trim() || '';
    if (!en || !name) { filtered.push({ id: ex.id, name: '', reason: 'no English name' }); continue; }
    if (name.length < 3 || /[^\x20-\x7EÀ-ɏ’]/.test(name) || !/[A-Za-z]{2}/.test(name)) {
      filtered.push({ id: ex.id, name, reason: 'name not usable (too short or not Latin script)' }); continue;
    }
    const exLicense = spdx(ex.license_id);
    const enLicense = spdx(en.license_id ?? ex.license_id);
    if (!exLicense || !enLicense) { filtered.push({ id: ex.id, name, reason: 'licence not on the allow-list' }); continue; }
    const override = tax.groupOverrides?.[String(ex.id)];
    let codes = override || ex.muscles.map((m) => lookup(tax.muscleCodes, m, 'wger muscle'));
    if (!codes.length && ex.category) codes = [lookup(tax.categoryCodes, ex.category, 'wger category')].filter(Boolean);
    if (!codes.length) { unmapped.push({ id: ex.id, name, category: ex.category || '' }); continue; }

    // Russian name: wger's own (human) Russian translation when usable and
    // licence-clean, else the reviewed LLM translation in names-ru.txt.
    const ru = ex.translations?.ru;
    const ruLicense = ru ? spdx(ru.license_id ?? ex.license_id) : null;
    const humanRu = ru && ruLicense && ruNameProblems(ru.name.trim()).length === 0 ? ru.name.trim().replace(/\s+/g, ' ') : '';
    const nameRu = humanRu || names.get(name) || '';
    /** @type {string[]} */
    const parts = [exLicense, enLicense, ...(humanRu && ruLicense ? [ruLicense] : [])];
    const license = parts.reduce((a, b) => (LICENSE_RANK.indexOf(b) > LICENSE_RANK.indexOf(a) ? b : a));
    const authors = [...new Set([ex.license_author, en.license_author, humanRu ? ru.license_author : '']
      .flatMap((a) => String(a || '').split(/\s*,\s*/)).map((a) => a.trim()).filter(Boolean))];
    const attribution = clip(`wger (wger.de)${authors.length ? `: ${authors.join(', ')}` : ''}`, 500);
    const primary = ex.muscles.map((m) => lookup(tax.muscles, m, 'wger muscle'));
    const secondary = ex.muscles_secondary.map((m) => lookup(tax.muscles, m, 'wger muscle'));
    const equipment = ex.equipment.map((e) => lookup(tax.equipment, e, 'wger equipment'));
    const description = [
      primary.length ? `Основные мышцы: ${primary.join(', ')}.` : '',
      secondary.length ? `Вспомогательные: ${secondary.join(', ')}.` : '',
      ex.category ? `Категория: ${lookup(tax.categories, ex.category, 'wger category')}.` : '',
      `Данные: ${attribution}, ${LICENSE_LABEL[license]}. Изменено: название переведено на русский.`,
    ].filter(Boolean).join(' ');
    candidates.push({
      source: WGER,
      external_id: String(ex.id),
      name_en: name,
      name_ru: nameRu,
      ru_from_wger: !!humanRu,
      groups: uniqueGroups(codes),
      equip: pickEquipment(ex.equipment.map((e) => lookup(equipCodes, e, 'wger equipment'))),
      equipment: equipment.length ? clip(equipment.join(', '), 60) : null,
      category: ex.category || '',
      description: clip(description, 4000),
      source_url: `https://wger.de/api/v2/exerciseinfo/${ex.id}/`,
      license,
      license_url: LICENSES[license],
      attribution,
    });
  }
  return { candidates, filtered, unmapped };
}
