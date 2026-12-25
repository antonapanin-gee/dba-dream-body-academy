import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cors = await import(new URL('../supabase/functions/_shared/cors.ts', import.meta.url).href);
const origin = 'https://app.fitoplatform.com';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('Адрес кабинетов совпадает в Pages, приглашениях и CORS', () => {
  assert.equal('https://' + read('CNAME').trim(), origin);
  const request = new Request('https://example.invalid/', { headers: { origin } });
  assert.equal(cors.appBaseUrl(request), origin + '/');
  assert.equal(cors.corsHeaders(request)['Access-Control-Allow-Origin'], origin);
  assert.equal(cors.appBaseUrl(new Request('https://example.invalid/')), origin + '/');
});

test('Прежний адрес CRM и публичный сайт не входят в список разрешённых адресов API', () => {
  for (const url of ['https://dba.geepix.art', 'https://fitoplatform.com', 'https://www.fitoplatform.com', 'http://app.fitoplatform.com']) {
    assert.equal(cors.isAllowedOrigin(url), false);
  }
});

test('Настройки переходов Supabase согласованы с новым доменом', () => {
  const config = read('supabase/config.toml');
  const workflow = read('.github/workflows/supabase-app-check.yml');
  const urls = /allow="([^"]+)"/.exec(workflow)?.[1].split(',') ?? [];
  for (const url of [origin, origin + '/**']) {
    assert.ok(config.includes('"' + url + '"'), url);
    assert.ok(urls.includes(url), url);
  }
  assert.ok(!config.includes('dba.geepix.art'));
  assert.ok(!urls.some(url => url.includes('dba.geepix.art')));
});
