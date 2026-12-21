import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as PDFLib from '../js/vendor/pdf-lib.esm.min.js';
import fontkit from '../js/vendor/fontkit.esm.js';
import { buildReportPdf, REPORT_PDF_ASSETS } from '../js/supabase/report-pdf.js';
import { reportDefaultSections } from '../js/supabase/progress-report.js';

const root = new URL('..', import.meta.url);
const fonts = {
  regular: new Uint8Array(await readFile(new URL(REPORT_PDF_ASSETS.regular, root))),
  bold: new Uint8Array(await readFile(new URL(REPORT_PDF_ASSETS.bold, root))),
};
const lib = { PDFDocument: PDFLib.PDFDocument, rgb: PDFLib.rgb, fontkit };
// a 2 × 2 red JPEG
const JPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDi6KKK+ZP3E//Z', 'base64'));

/** @returns {any} */
const report = (over = {}) => ({
  client: { id: 'c1', full_name: 'Анна Петрова' }, trainer: { id: 't1', full_name: 'Иван' },
  period: { from: '2026-11-24', to: '2026-12-21' }, generated_at: '2026-12-21T10:00:00Z',
  summary: { planned: 3, completed: 2, skipped: 1, adherence_pct: 67, tonnage_kg: 2350, weight_start: 70, weight_end: 67.5, weight_delta: -2.5 },
  weight: [{ measured_at: '2026-11-25T08:00:00Z', weight_kg: 70 }, { measured_at: '2026-12-20T08:00:00Z', weight_kg: 67.5 }],
  exercises: [{ name: 'Присед → глубокий', times: 2, first: { on: '2026-11-26', sets: 3, top_weight: 50, top_reps: 8, plan_weight: 50 },
    last: { on: '2026-12-19', sets: 3, top_weight: 62.5, top_reps: 6, plan_weight: 60 }, best: { on: '2026-12-19', weight: 62.5, reps: 6 } }],
  weeks: [{ week_start: '2026-11-23', planned: 1, completed: 1, tonnage_kg: 1000 }, { week_start: '2026-11-30', planned: 0, completed: 0, tonnage_kg: 0 },
    { week_start: '2026-12-14', planned: 2, completed: 1, tonnage_kg: 1350 }],
  photos: null, photos_hidden: false, package: null, ...over,
});
const load = (bytes) => PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
/** Every /FontName and the number of image XObjects, read through pdf-lib (object streams are compressed). */
const inside = (doc) => {
  const fonts = new Set(); let images = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj?.dict ?? obj;
    if (!dict?.get) continue;
    const name = dict.get(PDFLib.PDFName.of('FontName'));
    if (name) fonts.add(String(name));
    if (String(dict.get(PDFLib.PDFName.of('Subtype'))) === '/Image') images++;
  }
  return { fonts: [...fonts], images };
};

test('buildReportPdf: a real A4 PDF with the client in the title and PT Sans embedded', async () => {
  const bytes = await buildReportPdf(lib, { report: report(), sections: reportDefaultSections(), fonts, now: new Date('2026-12-21T10:00:00Z') });
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-');
  const doc = await load(bytes);
  assert.equal(doc.getPageCount(), 1);
  const [w, h] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
  assert.ok(Math.abs(w - 595.28) < 0.5 && Math.abs(h - 841.89) < 0.5, `${w}×${h}`);
  assert.equal(doc.getTitle(), 'Отчёт о прогрессе — Анна Петрова');
  const { fonts: used, images } = inside(doc);
  assert.ok(used.some((f) => /PTSans-Regular/.test(f)) && used.some((f) => /PTSans-Bold/.test(f)), used.join(', '));
  assert.equal(images, 0); // no photos by default
  assert.ok(bytes.length < 120000, `${bytes.length} bytes — the font must be a subset`);
});

test('buildReportPdf: photos only when ticked; a long report breaks into pages with «стр. N из M»', async () => {
  const photos = { count: 2, first: { id: 'f1', taken_on: '2026-11-25', angle: 'front', storage_path: 'c1/a.jpg' }, last: { id: 'f2', taken_on: '2026-12-20', angle: 'front', storage_path: 'c1/b.jpg' } };
  const many = Array.from({ length: 60 }, (_, i) => ({ measured_at: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00Z`, weight_kg: 70 - i / 10 }));
  const sections = { ...reportDefaultSections(), photos: true, package: true };
  const bytes = await buildReportPdf(lib, {
    report: report({ photos, weight: many, package: { title: 'Пакет 8', sessions_total: 8, sessions_used: 3, starts_on: '2026-12-01', ends_on: null, paid_at: '2026-12-01T10:00:00Z' } }),
    sections, fonts, photos: { first: { bytes: JPEG, kind: 'jpg' }, last: { bytes: new Uint8Array([1, 2, 3]), kind: 'jpg' } },
  });
  const doc = await load(bytes);
  assert.ok(doc.getPageCount() >= 2, `${doc.getPageCount()} pages`);
  assert.equal(inside(doc).images, 1); // the broken second photo becomes a «нет фото» box
});

test('buildReportPdf: hidden photos and an empty period do not break the file', async () => {
  const bytes = await buildReportPdf(lib, {
    report: report({ photos_hidden: true, weight: [], exercises: [], weeks: [], summary: { planned: 0, completed: 0, skipped: 0, adherence_pct: null, tonnage_kg: 0, weight_start: null, weight_end: null, weight_delta: null } }),
    sections: { ...reportDefaultSections(), photos: true }, fonts,
  });
  const doc = await load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(inside(doc).images, 0);
});
