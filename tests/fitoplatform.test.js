import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cors = await import(new URL('../supabase/functions/_shared/cors.ts', import.meta.url).href);
const origins = ['https://dba.geepix.art', 'https://app.fitoplatform.com'];

test('Кабинеты DBA сохраняют исходный адрес для приглашений на обоих доменах', () => {
  for (const origin of origins) {
    const request = new Request('https://example.invalid/', { headers: { origin } });
    assert.equal(cors.appBaseUrl(request), origin + '/');
    assert.equal(cors.corsHeaders(request)['Access-Control-Allow-Origin'], origin);
  }
  assert.equal(cors.appBaseUrl(new Request('https://example.invalid/')), origins[0] + '/');
});

test('Публичный сайт и другие поддомены не получают доступ к API кабинетов', () => {
  for (const origin of ['https://fitoplatform.com', 'https://www.fitoplatform.com', 'http://app.fitoplatform.com']) {
    assert.equal(cors.isAllowedOrigin(origin), false);
  }
});

test('Локальный и размещённый Supabase принимают переходы по ссылкам обоих доменов', () => {
  const config = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  const workflow = readFileSync(new URL('../.github/workflows/supabase-app-check.yml', import.meta.url), 'utf8');
  const urls = /allow="([^"]+)"/.exec(workflow)?.[1].split(',') ?? [];
  for (const origin of origins) {
    for (const url of [origin, origin + '/**']) {
      assert.ok(config.includes('"' + url + '"'), url);
      assert.ok(urls.includes(url), url);
    }
  }
});
