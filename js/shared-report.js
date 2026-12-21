// Раунд 4, этап 2, пункт 6 (owner-approved 2026-12-21), DBA-M18: report.html — a client's progress
// report opened by a link, without signing in. The token comes only from the URL fragment (#t=…);
// the stored snapshot is asked from get_shared_report. No session is kept or read: the client is
// created without persistence and without reading auth fragments, so a visitor's own sign-in does
// not matter and the token is never taken for an auth callback.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createDbaClient } from './supabase/client.js';
import { reportSheetHtml, reportFileName } from './supabase/progress-report.js';
import { getSharedReport, linkExpiryText, reportLinkErrorMessage, sectionsFromList, tokenFromHash } from './supabase/report-links.js';
import { esc } from './supabase/catalogue-cards.js';

const app = /** @type {HTMLElement} */ (document.getElementById('app'));
const sb = createDbaClient({
  createClient: (url, key) => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
  config: /** @type {any} */ (window).DBA_SUPABASE_CONFIG,
});

/** @param {string} text */
const fail = (text) => {
  app.innerHTML = `<div class="card" data-shared-error><h1>Отчёт недоступен</h1><p>${esc(text)}</p><p class="mut">Попросите у клиента новую ссылку.</p></div>`;
};

/** @param {string} url */
async function bytes(url) { const res = await fetch(url); if (!res.ok) throw new Error(`asset ${res.status}`); return new Uint8Array(await res.arrayBuffer()); }

/** @param {any} shared */
function show(shared) {
  const sections = sectionsFromList(shared.sections);
  const report = shared.report;
  app.innerHTML = `<h1 class="report-title">Отчёт о прогрессе</h1>
  <p class="shared-note mut" data-shared-expiry>Ссылка действует до ${esc(linkExpiryText(shared.expires_at))}. Отчёт сформирован, когда ссылку создали; новые данные сюда не попадают.</p>
  <div class="shared-bar"><button type="button" class="pri" data-shared-download>Скачать PDF</button><button type="button" data-shared-print>Печать</button>
  <span class="mut" data-shared-message></span></div>
  ${reportSheetHtml(report, { sections })}`;
  const msg = /** @type {HTMLElement} */ (app.querySelector('[data-shared-message]'));
  app.querySelector('[data-shared-print]')?.addEventListener('click', () => window.print());
  const dl = /** @type {HTMLButtonElement} */ (app.querySelector('[data-shared-download]'));
  dl.addEventListener('click', async () => {
    dl.disabled = true; msg.textContent = 'Готовим PDF…';
    try {
      const mod = await import('./supabase/report-pdf.js');
      const A = mod.REPORT_PDF_ASSETS;
      const [pdf, fk, regular, bold] = await Promise.all([import(`../${A.pdfLib}`), import(`../${A.fontkit}`), bytes(A.regular), bytes(A.bold)]);
      const out = await mod.buildReportPdf({ PDFDocument: pdf.PDFDocument, rgb: pdf.rgb, fontkit: fk.default }, { report, sections, fonts: { regular, bold }, photos: {} });
      const href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = href; a.download = reportFileName(report); a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      msg.textContent = 'PDF скачан.';
    } catch {
      msg.textContent = 'Не удалось собрать PDF. Попробуйте «Печать» → «Сохранить как PDF».';
    } finally { dl.disabled = false; }
  });
}

const token = tokenFromHash(location.hash);
if (!token) fail('В адресе нет ключа ссылки — возможно, ссылку скопировали не полностью.');
else {
  getSharedReport(sb, token).then(show, (err) => fail(reportLinkErrorMessage(err)));
}
