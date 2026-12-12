// Prints one field of the PUBLIC browser config (supabase-config.js):
//   node scripts/read-public-config.cjs url|anonKey
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ctx = { window: {} };
vm.runInNewContext(readFileSync(require('node:path').join(__dirname, '..', 'supabase-config.js'), 'utf8'), ctx);
const field = process.argv[2];
const cfg = ctx.window.DBA_SUPABASE_CONFIG || {};
if (!cfg[field]) { console.error(`supabase-config.js has no ${field}`); process.exit(1); }
console.log(cfg[field]);
