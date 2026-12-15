// Fetches a trimmed, reproducible snapshot of the wger exercise database
// (https://wger.de/api/v2/, read-only, no API key) for the DBA-M05 import.
//
//   node scripts/exercise-import/wger/fetch-snapshot.mjs
//
// Writes scripts/exercise-import/wger/snapshot.json and snapshot.sha256. Commit
// both, then run scripts/exercise-import/build-migrations.mjs. wger has no data
// revisions, so the committed snapshot *is* the pin.
//
// Kept per exercise: id, uuid, last_update, category, primary/secondary muscles
// (Latin names), equipment, licence (+ author) of the exercise, and for English
// and Russian only the translation's name, licence and author. Descriptions,
// images and videos are NOT kept: they are out of scope for this import
// (descriptions are a separate, later stage; media is out of scope).
//
// Language and licence ids are resolved from the API, never hard-coded.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const API = 'https://wger.de/api/v2/';
const here = dirname(fileURLToPath(import.meta.url));

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Reads every page of a paginated list endpoint. */
async function getAll(path) {
  const out = [];
  let url = `${API}${path}${path.includes('?') ? '&' : '?'}limit=100&offset=0`;
  while (url) {
    const page = await getJson(url);
    out.push(...page.results);
    url = page.next;
  }
  return out;
}

const pick = (/** @type {any} */ v) => (v && typeof v === 'object' ? v.id : v);

/**
 * Trims one /exerciseinfo/ record to the fields the import uses.
 * @param {any} ex @param {{en: number, ru: number|null}} lang
 */
export function trimExercise(ex, lang) {
  const tr = (/** @type {number|null} */ id) => {
    const t = id == null ? null : (ex.translations || []).find((x) => pick(x.language) === id);
    return t ? { id: t.id, name: String(t.name || '').trim(), license_id: pick(t.license), license_author: t.license_author || '' } : null;
  };
  return {
    id: ex.id,
    uuid: ex.uuid,
    last_update: ex.last_update || null,
    category: ex.category?.name ?? null,
    muscles: (ex.muscles || []).map((m) => m.name),
    muscles_secondary: (ex.muscles_secondary || []).map((m) => m.name),
    equipment: (ex.equipment || []).map((e) => e.name),
    license_id: pick(ex.license),
    license_author: ex.license_author || '',
    translations: { en: tr(lang.en), ru: tr(lang.ru) },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const languages = await getAll('language/');
  const en = languages.find((l) => l.short_name === 'en')?.id;
  const ru = languages.find((l) => l.short_name === 'ru')?.id ?? null;
  if (!en) throw new Error('wger language "en" not found');
  const licenses = Object.fromEntries((await getAll('license/')).map((l) => [l.id, { full_name: l.full_name, short_name: l.short_name, url: l.url }]));
  const exercises = (await getAll('exerciseinfo/'))
    .map((ex) => trimExercise(ex, { en, ru }))
    .sort((a, b) => a.id - b.id);
  const snapshot = { api: API, fetched_at: new Date().toISOString().slice(0, 10), languages: { en, ru }, licenses, exercises };
  const text = `${JSON.stringify(snapshot, null, 1)}\n`;
  writeFileSync(join(here, 'snapshot.json'), text);
  writeFileSync(join(here, 'snapshot.sha256'), `${createHash('sha256').update(text).digest('hex')}\n`);
  console.log(`wger snapshot: ${exercises.length} exercises, ${Object.keys(licenses).length} licences, en=${en} ru=${ru}`);
}
