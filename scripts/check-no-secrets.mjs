// Fails if tracked files look like they contain Supabase secrets.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n').filter((f) => f && !f.startsWith('node_modules/') && f !== 'package-lock.json');

/** @type {Array<[RegExp, string]>} */
const patterns = [
  [/sb_secret_[A-Za-z0-9_-]{10,}/, 'Supabase secret key'],
  [/sbp_[A-Za-z0-9]{20,}/, 'Supabase personal access token'],
  [/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT (anon/service key) — keep keys out of the repo'],
  [/postgres(ql)?:\/\/[^:\s/]+:[^@\s]{6,}@/, 'database URL with password'],
];

let bad = 0;
for (const f of files) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const [re, label] of patterns) {
    if (re.test(text)) { console.error(`${f}: possible ${label}`); bad++; }
  }
}
if (bad) process.exit(1);
console.log(`check-no-secrets: ${files.length} files clean`);
