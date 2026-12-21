// @ts-check
// Раунд 3, этап 3 — DBA-M18-2 «Скачать PDF» (flag `progressReports`): the progress report as a real
// A4 PDF file built in the browser with pdf-lib — nothing is sent anywhere, nothing is stored.
//   * The font is PT Sans (OFL, assets/fonts/): Latin + Cyrillic + punctuation, cut down beforehand
//     with fonttools (js/vendor/README.md) and embedded whole — pdf-lib's own subsetting drops glyphs
//     of this font. Cyrillic text stays text (searchable, copyable). A character the font has no
//     glyph for is replaced (→ becomes —, anything else ?).
//   * Charts are vector (lines and bars drawn by pdf-lib), photos are JPEG bytes the caller has
//     already fetched by signed links and shrunk to ≤ 800 px.
//   * Every page ends with «Сформировано в DBA <дата> · Конфиденциально · стр. N из M».
// Pure: pdf-lib, fontkit and the font bytes are passed in (browser: js/vendor/, tests: the same files).
import {
  REPORT_SECTION_LABELS, reportDate, reportDeltaText, reportNumber, reportShortDate, reportWorkoutsWord,
} from './progress-report.js';

/** @typedef {import('./progress-report.js').ProgressReport} ProgressReport */
/** @typedef {import('./progress-report.js').ReportSections} ReportSections */
/** @typedef {{ bytes: Uint8Array | ArrayBuffer, kind: 'jpg' | 'png' } | null | undefined} PdfImage */

const A4 = /** @type {[number, number]} */ ([595.28, 841.89]);
const M = 42; // page margin, pt
const FOOT = 30; // space kept for the footer
const INK = [0.09, 0.125, 0.07];
const MUTED = [0.36, 0.37, 0.33];
const LINE = [0.886, 0.902, 0.863];
const GREEN = [0.373, 0.561, 0.11];
const LIME = [0.624, 0.788, 0.18];
const TINT = [0.957, 0.98, 0.894];

/** Replacements for characters PT Sans has no glyph for. */
const FALLBACK = /** @type {Record<string, string>} */ ({ '→': '—', '✓': '+', '\u202f': ' ', '\u00a0': ' ' });

/**
 * Build the PDF.
 * @param {{ PDFDocument: any, rgb: (r: number, g: number, b: number) => any, fontkit: any }} lib
 * @param {{ report: ProgressReport, sections: ReportSections, fonts: { regular: Uint8Array | ArrayBuffer, bold: Uint8Array | ArrayBuffer },
 *   photos?: { first?: PdfImage, last?: PdfImage }, generatedOn?: string, now?: Date }} input
 * @returns {Promise<Uint8Array>}
 */
export async function buildReportPdf(lib, { report: r, sections, fonts, photos = {}, generatedOn = '', now = new Date() }) {
  const { PDFDocument, rgb, fontkit } = lib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const title = `Отчёт о прогрессе — ${r.client?.full_name || 'клиент'}`;
  doc.setTitle(title);
  doc.setAuthor('DBA — Dream Body Academy');
  doc.setSubject(`Период ${reportDate(r.period?.from)} — ${reportDate(r.period?.to)}`);
  doc.setCreator('DBA');
  doc.setProducer('DBA (pdf-lib)');
  doc.setCreationDate(now);
  const regular = await doc.embedFont(fonts.regular, { subset: false });
  const bold = await doc.embedFont(fonts.bold, { subset: false });
  const glyphs = fontkit.create(toBytes(fonts.regular));
  /** @param {unknown} s */
  const safe = (s) => [...String(s ?? '')].map((c) => FALLBACK[c] ?? (c === '\n' || glyphs.hasGlyphForCodePoint(c.codePointAt(0)) ? c : '?')).join('');
  const color = (/** @type {number[]} */ c) => rgb(c[0], c[1], c[2]);

  /** @type {any[]} */
  const pages = [];
  let page = /** @type {any} */ (null);
  let y = 0;
  const W = A4[0] - 2 * M;
  const newPage = () => { page = doc.addPage(A4); pages.push(page); y = A4[1] - M; };
  /** Keep `h` points free on the current page, else go on to a new one. @param {number} h */
  const need = (h) => { if (y - h < M + FOOT) newPage(); };
  /** @param {string} s @param {any} font @param {number} size */
  const width = (s, font, size) => font.widthOfTextAtSize(s, size);
  /** Split into lines no wider than `max`. @param {string} s @param {any} font @param {number} size @param {number} max */
  const wrap = (s, font, size, max) => {
    const out = [];
    for (const para of safe(s).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (line && width(next, font, size) > max) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  };
  /** Text at the cursor (wrapped), moving it down. */
  const text = (/** @type {string} */ s, { size = 10, font = regular, ink = INK, x = M, max = W, gap = 3 } = {}) => {
    for (const line of wrap(s, font, size, max)) {
      need(size + gap);
      y -= size;
      page.drawText(line, { x, y, size, font, color: color(ink) });
      y -= gap;
    }
  };
  /** A section heading kept on one page with the first `keep` points of what follows. */
  const heading = (/** @type {string} */ s, keep = 40) => { need(30 + keep); y -= 10; text(s, { size: 14, font: bold, gap: 6 }); };
  const rule = (/** @type {number[]} */ ink = LINE, thickness = 0.8) => { page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness, color: color(ink) }); };

  /**
   * A table with page breaks (the header row repeats on a new page).
   * @param {string[]} head @param {string[][]} rows @param {number[]} cols relative widths
   */
  const table = (head, rows, cols) => {
    const total = cols.reduce((a, b) => a + b, 0);
    const widths = cols.map((c) => (c / total) * W);
    const size = 9;
    const layout = (/** @type {string[]} */ cells, /** @type {any} */ font) => {
      const lines = cells.map((c, i) => wrap(c, font, size, widths[i] - 6));
      return { lines, h: Math.max(...lines.map((l) => l.length)) * (size + 2) + 6 };
    };
    const draw = (/** @type {{ lines: string[][], h: number }} */ row, /** @type {any} */ font) => {
      let x = M;
      row.lines.forEach((l, i) => {
        l.forEach((line, k) => page.drawText(line, { x: x + 3, y: y - 3 - size - k * (size + 2), size, font, color: color(INK) }));
        x += widths[i];
      });
      y -= row.h;
      rule();
    };
    const top = layout(head, bold);
    need(top.h + 14);
    draw(top, bold);
    for (const cells of rows) {
      const row = layout(cells, regular);
      if (y - row.h < M + FOOT) { newPage(); draw(top, bold); } // the header repeats on a new page
      draw(row, regular);
    }
    y -= 6;
  };

  newPage();
  // ---- header
  text('DBA · Dream Body Academy', { size: 9, font: bold, ink: MUTED, gap: 8 });
  text('Отчёт о прогрессе', { size: 22, font: bold, gap: 8 });
  text(`${r.client?.full_name || 'Клиент'}${r.trainer?.full_name ? ` · тренер ${r.trainer.full_name}` : ''}`, { size: 12, font: bold, gap: 5 });
  text(`Период: ${reportDate(r.period?.from)} — ${reportDate(r.period?.to)}`, { size: 10, ink: MUTED, gap: 10 });
  rule(LIME, 2);
  y -= 6;

  // ---- summary: four tiles
  const s = r.summary || /** @type {any} */ ({});
  heading(REPORT_SECTION_LABELS.summary, 60);
  const tiles = [
    [String(s.completed ?? 0), `из ${s.planned ?? 0} ${reportWorkoutsWord(Number(s.planned ?? 0))}`],
    [s.adherence_pct === null || s.adherence_pct === undefined ? '—' : `${s.adherence_pct} %`, 'выполнено'],
    [`${reportNumber(s.tonnage_kg, 0)} кг`, 'тоннаж'],
    [reportDeltaText(s.weight_delta), s.weight_start !== null && s.weight_start !== undefined ? `вес ${reportNumber(s.weight_start)} — ${reportNumber(s.weight_end)} кг` : 'вес'],
  ];
  need(58);
  const tw = (W - 3 * 8) / 4;
  tiles.forEach(([value, label], i) => {
    const x = M + i * (tw + 8);
    page.drawRectangle({ x, y: y - 52, width: tw, height: 52, color: color(TINT) });
    page.drawText(safe(value), { x: x + 8, y: y - 24, size: 16, font: bold, color: color(INK) });
    page.drawText(safe(label), { x: x + 8, y: y - 42, size: 8.5, font: regular, color: color(MUTED) });
  });
  y -= 60;
  if (s.skipped) text(`Пропущено: ${s.skipped}`, { size: 9, ink: MUTED });

  // ---- weight
  if (sections.weight) {
    heading(REPORT_SECTION_LABELS.weight, r.weight?.length > 1 ? 150 : 40);
    const pts = (r.weight || []).map((p) => ({ on: String(p.measured_at).slice(0, 10), kg: Number(p.weight_kg) }));
    if (!pts.length) text('За период замеров веса нет.', { ink: MUTED });
    else {
      if (pts.length > 1) {
        const h = 110;
        need(h + 10);
        const min = Math.min(...pts.map((p) => p.kg)), max = Math.max(...pts.map((p) => p.kg)), span = max - min || 1;
        const top = y - 12, bottom = y - h + 14, left = M + 40, right = M + W - 10;
        const xy = pts.map((p, i) => [left + (i * (right - left)) / (pts.length - 1), bottom + ((p.kg - min) * (top - bottom)) / span]);
        page.drawText(safe(`${reportNumber(max)} кг`), { x: M, y: top - 3, size: 8, font: regular, color: color(MUTED) });
        page.drawText(safe(`${reportNumber(min)} кг`), { x: M, y: bottom - 3, size: 8, font: regular, color: color(MUTED) });
        for (let i = 1; i < xy.length; i++) page.drawLine({ start: { x: xy[i - 1][0], y: xy[i - 1][1] }, end: { x: xy[i][0], y: xy[i][1] }, thickness: 1.8, color: color(GREEN) });
        for (const [cx, cy] of xy) page.drawCircle({ x: cx, y: cy, size: 2.6, color: color(GREEN) });
        y -= h;
      }
      table(['Дата', 'Вес'], pts.map((p) => [reportDate(p.on), `${reportNumber(p.kg)} кг`]), [3, 2]);
    }
  }

  // ---- working weights
  if (sections.exercises) {
    heading(REPORT_SECTION_LABELS.exercises);
    /** @param {any} e */
    const exec = (e) => (e ? `${reportNumber(e.top_weight)} кг × ${e.top_reps ?? '—'} · ${e.sets} подх. (${reportShortDate(e.on)})` : '—');
    if (!r.exercises?.length) text('За период выполненных упражнений нет.', { ink: MUTED });
    else {
      table(['Упражнение', 'Раз', 'В начале', 'В конце', 'План', 'Лучший'], r.exercises.map((x) => [
        x.name, String(x.times), exec(x.first), exec(x.last),
        x.last?.plan_weight === null || x.last?.plan_weight === undefined ? '—' : `${reportNumber(x.last.plan_weight)} кг`,
        x.best?.weight === null || x.best?.weight === undefined ? '—' : `${reportNumber(x.best.weight)} кг × ${x.best.reps ?? '—'}`,
      ]), [3.2, 0.8, 3, 3, 1.2, 1.8]);
    }
  }

  // ---- weeks
  if (sections.weeks) {
    heading(REPORT_SECTION_LABELS.weeks, r.weeks?.length ? 130 : 40);
    const weeks = r.weeks || [];
    if (weeks.length) {
      const h = 90;
      need(h + 10);
      const maxPlan = Math.max(1, ...weeks.map((w) => Number(w.planned)));
      const slot = W / weeks.length, bw = Math.min(28, slot - 6), base = y - h + 14, full = h - 26;
      weeks.forEach((w, i) => {
        const x = M + i * slot + (slot - bw) / 2;
        const ph = (Number(w.planned) / maxPlan) * full, dh = (Number(w.completed) / maxPlan) * full;
        if (ph) page.drawRectangle({ x, y: base, width: bw, height: ph, color: color(LINE) });
        if (dh) page.drawRectangle({ x, y: base, width: bw, height: dh, color: color(LIME) });
        page.drawText(safe(reportShortDate(w.week_start)), { x, y: base - 11, size: 7.5, font: regular, color: color(MUTED) });
      });
      y -= h;
    }
    table(['Неделя с', 'Выполнено / план', 'Тоннаж'], weeks.map((w) => [reportDate(w.week_start), `${w.completed} / ${w.planned}`, `${reportNumber(w.tonnage_kg, 0)} кг`]), [3, 2, 2]);
  }

  // ---- photos (only when ticked)
  if (sections.photos) {
    heading(REPORT_SECTION_LABELS.photos, r.photos && !r.photos_hidden ? 256 : 40);
    const ph = r.photos;
    if (r.photos_hidden) text('Клиент скрыл фотографии от тренера.', { ink: MUTED });
    else if (!ph) text('За период фотографий нет.', { ink: MUTED });
    else {
      /** @type {Array<{ meta: any, img: PdfImage, cap: string }>} */
      const items = [{ meta: ph.first, img: photos.first, cap: 'До' }, ...(ph.count > 1 ? [{ meta: ph.last, img: photos.last, cap: 'После' }] : [])];
      const boxW = (W - 12) / 2, boxH = 230;
      need(boxH + 24);
      for (const [i, { meta, img, cap }] of items.entries()) {
        const x = M + i * (boxW + 12);
        const embedded = img?.bytes ? await (img.kind === 'png' ? doc.embedPng(img.bytes) : doc.embedJpg(img.bytes)).catch(() => null) : null;
        if (embedded) {
          const k = Math.min(boxW / embedded.width, boxH / embedded.height);
          const w = embedded.width * k, h = embedded.height * k;
          page.drawImage(embedded, { x: x + (boxW - w) / 2, y: y - boxH + (boxH - h), width: w, height: h });
        } else {
          page.drawRectangle({ x, y: y - boxH, width: boxW, height: boxH, color: color([0.945, 0.945, 0.937]) });
          page.drawText(safe('нет фото'), { x: x + boxW / 2 - 18, y: y - boxH / 2, size: 10, font: regular, color: color(MUTED) });
        }
        page.drawText(safe(`${cap}${meta ? ` · ${reportDate(meta.taken_on)}` : ''}`), { x, y: y - boxH - 13, size: 9, font: regular, color: color(MUTED) });
      }
      y -= boxH + 22;
    }
  }

  // ---- package (only when ticked)
  if (sections.package) {
    heading(REPORT_SECTION_LABELS.package);
    const p = r.package;
    text(p ? `${p.title}: использовано ${p.sessions_used} из ${p.sessions_total}${p.ends_on ? `, до ${reportDate(p.ends_on)}` : ''}; ${p.paid_at ? 'оплачен' : 'не оплачен'}` : 'Активного пакета нет.', { ink: p ? INK : MUTED });
  }

  // ---- footer on every page
  const on = generatedOn || reportDate(String(r.generated_at || '').slice(0, 10));
  pages.forEach((pg, i) => {
    const line = safe(`Сформировано в DBA ${on} · Конфиденциально · стр. ${i + 1} из ${pages.length}`);
    pg.drawLine({ start: { x: M, y: M + 14 }, end: { x: M + W, y: M + 14 }, thickness: 0.6, color: color(LINE) });
    pg.drawText(line, { x: M, y: M, size: 8, font: regular, color: color(MUTED) });
  });
  return doc.save();
}

/** @param {Uint8Array | ArrayBuffer} b */
function toBytes(b) { return b instanceof Uint8Array ? b : new Uint8Array(b); }

/** Where the browser loads the PDF toolkit from (same origin, loaded only on «Скачать PDF»). */
export const REPORT_PDF_ASSETS = Object.freeze({
  pdfLib: 'js/vendor/pdf-lib.esm.min.js',
  fontkit: 'js/vendor/fontkit.esm.js',
  regular: 'assets/fonts/PTSans-Regular.ttf',
  bold: 'assets/fonts/PTSans-Bold.ttf',
});
