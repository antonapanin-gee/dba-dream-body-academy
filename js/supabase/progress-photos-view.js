// @ts-check
// DBA-M08, раунд 2, правка 7: the HTML of «Мои фотографии» — the client's page
// (switch «Показывать тренеру», upload form, «до / после», feed by dates), the
// photo viewer, the trainer's tile on the client card and the soft reminder.
// Pure functions: index.html keeps the state and wires the events
// (data-* attributes); images come as signed links in `urls` ({ path: url }).
import { ANGLES, angleLabel, captionFor, groupByDate, photoDateText, sortPhotos } from './progress-photos.js';

/** @param {unknown} v */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

/** @typedef {import('./progress-photos.js').Photo} Photo */
/** @typedef {{ weights?: import('./progress-photos.js').Weight[], measures?: import('./progress-photos.js').Measures | null }} Captions */

/** The image of a photo, or a grey box while the link is loading. @param {Photo} p @param {Record<string, string>} urls @param {string} [cls] */
function img(p, urls, cls = 'photo-img') {
  const src = urls?.[p.storage_path];
  const alt = `Фото ${photoDateText(p.taken_on)}, ${angleLabel(p.angle).toLowerCase()}`;
  return src
    ? `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async">`
    : `<span class="${cls} photo-img-wait" role="img" aria-label="${esc(alt)}"></span>`;
}

/** «Показывать мои фотографии тренеру» (the client). @param {{ visible: boolean, busy?: boolean, hasTrainer?: boolean }} p */
export function visibilityToggleHtml({ visible, busy = false, hasTrainer = true }) {
  return `<div class="card photo-visibility">
    <label class="photo-switch"><input type="checkbox" role="switch" data-photos-visible${visible ? ' checked' : ''}${busy ? ' disabled' : ''}>
      <span><b>Показывать мои фотографии тренеру</b>
      <span class="mut">${visible
        ? (hasTrainer ? 'Тренер видит ленту и сравнение. Больше никто.' : 'Когда у вас будет тренер, он увидит ленту и сравнение. Больше никто.')
        : 'Фото видите только вы. Тренер увидит, что фото скрыты.'}</span></span></label>
  </div>`;
}

/**
 * The upload form. `pick` is the chosen file (a preview link) or null.
 * @param {{ today: string, takenOn: string, angle: string, preview?: string, busy?: boolean, message?: string, error?: boolean, camera?: boolean }} p
 */
export function uploadFormHtml({ today, takenOn, angle, preview = '', busy = false, message = '', error = false, camera = false }) {
  const angles = ANGLES.map((a) => `<label class="photo-angle"><input type="radio" name="photo-angle" value="${a.code}" data-photo-angle${a.code === angle ? ' checked' : ''}${busy ? ' disabled' : ''}><span>${esc(a.label)}</span></label>`).join('');
  return `<form class="card photo-upload" data-photo-form novalidate>
    <h2>Добавить фото</h2>
    <div class="photo-upload-pick">
      ${preview ? `<img class="photo-upload-preview" src="${esc(preview)}" alt="Выбранное фото">` : '<span class="photo-upload-preview photo-upload-empty" aria-hidden="true">＋</span>'}
      <div class="photo-upload-buttons">
        <label class="btnlink${preview ? '' : ' pri'}" for="photo-file">${preview ? 'Выбрать другое' : 'Выбрать фото'}</label>
        <input id="photo-file" class="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" data-photo-file${busy ? ' disabled' : ''}>
        ${camera ? `<label class="btnlink" for="photo-camera">Сделать фото</label>
        <input id="photo-camera" class="visually-hidden" type="file" accept="image/*" capture="environment" data-photo-file${busy ? ' disabled' : ''}>` : ''}
        <p class="mut">JPG, PNG или WebP до 20 МБ — уменьшим сами.</p>
      </div>
    </div>
    <div class="photo-upload-meta">
      <label>Дата фото<input type="date" data-photo-date value="${esc(takenOn)}" max="${esc(today)}"${busy ? ' disabled' : ''}></label>
      <fieldset class="photo-angles"><legend>Ракурс</legend>${angles}</fieldset>
    </div>
    <p class="photo-msg${error ? ' is-error' : ''}" data-photo-msg role="status" aria-live="polite">${esc(message)}</p>
    <button type="submit" class="pri" data-photo-save${busy || !preview ? ' disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить фото'}</button>
  </form>`;
}

/**
 * The feed: one block per date (newest first), the caption (weight, girths) and
 * the photos of that day. @param {Photo[]} photos
 * @param {{ urls: Record<string, string>, captions?: Captions, hrefOf: (p: Photo) => string, now?: Date }} o
 */
export function feedHtml(photos, { urls, captions = {}, hrefOf, now = new Date() }) {
  const groups = groupByDate(photos);
  if (!groups.length) return '';
  return `<section class="photo-feed" aria-label="Лента фото по датам">
    ${groups.map((g) => {
      const cap = captionFor(g.on, captions, now);
      return `<article class="photo-day" data-photo-day="${esc(g.on)}">
        <header><h3>${esc(photoDateText(g.on, now))}</h3>${cap ? `<p class="mut photo-caption" data-photo-caption>${esc(cap)}</p>` : ''}</header>
        <div class="photo-grid">${g.photos.map((p) => `<a class="photo-thumb" href="${esc(hrefOf(p))}" data-photo-id="${esc(p.id)}">
          ${img(p, urls, 'photo-img')}<span class="photo-angle-tag">${esc(angleLabel(p.angle))}</span></a>`).join('')}</div>
      </article>`;
    }).join('')}
  </section>`;
}

/** One <option> label: «19 дек · спереди». @param {Photo} p @param {Date} now */
const optionLabel = (p, now) => `${photoDateText(p.taken_on, now)} · ${angleLabel(p.angle).toLowerCase()}`;

/**
 * «Сравнить до / после»: two photos chosen by date, shown as a slider (one over
 * the other, the divider dragged with a range input) or side by side; each with
 * its date and caption. @param {Photo[]} photos
 * @param {{ before: string, after: string, mode?: 'slider' | 'side', pos?: number, urls: Record<string, string>, captions?: Captions, now?: Date }} o
 */
export function compareHtml(photos, { before, after, mode = 'slider', pos = 50, urls, captions = {}, now = new Date() }) {
  const list = sortPhotos(photos);
  if (list.length < 2) return '';
  const a = list.find((p) => p.id === before) || list[list.length - 1];
  const b = list.find((p) => p.id === after) || list[0];
  const options = (/** @type {string} */ sel) => list.map((p) => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(optionLabel(p, now))}</option>`).join('');
  const label = (/** @type {Photo} */ p, /** @type {string} */ what) => {
    const cap = captionFor(p.taken_on, captions, now);
    return `<span class="photo-compare-label"><b>${what}: ${esc(photoDateText(p.taken_on, now))}</b>${cap ? `<span>${esc(cap)}</span>` : ''}</span>`;
  };
  const p = Math.min(100, Math.max(0, Math.round(Number(pos) || 50)));
  const stage = mode === 'side'
    ? `<div class="photo-compare-side" data-compare-mode="side">
        <figure>${img(a, urls, 'photo-compare-img')}<figcaption>${label(a, 'До')}</figcaption></figure>
        <figure>${img(b, urls, 'photo-compare-img')}<figcaption>${label(b, 'После')}</figcaption></figure>
      </div>`
    : `<div class="photo-compare-slider" data-compare-mode="slider" style="--pos:${p}%">
        <div class="photo-compare-frame">
          ${img(a, urls, 'photo-compare-img')}
          <div class="photo-compare-after" data-compare-after>${img(b, urls, 'photo-compare-img')}</div>
          <span class="photo-compare-divider" aria-hidden="true"></span>
          <span class="photo-compare-chip is-before">До</span><span class="photo-compare-chip is-after">После</span>
        </div>
        <input type="range" min="0" max="100" step="1" value="${p}" data-compare-pos aria-label="Граница между фото «до» и «после»">
        <div class="photo-compare-captions">${label(a, 'До')}${label(b, 'После')}</div>
      </div>`;
  return `<section class="card photo-compare" aria-label="Сравнение до и после">
    <h2>Сравнить до / после</h2>
    <div class="photo-compare-pick">
      <label>До<select data-compare-before>${options(a.id)}</select></label>
      <label>После<select data-compare-after-select>${options(b.id)}</select></label>
      <div class="photo-compare-modes" role="group" aria-label="Вид сравнения">
        <button type="button" data-compare-set-mode="slider" aria-pressed="${mode !== 'side'}">Слайдер</button>
        <button type="button" data-compare-set-mode="side" aria-pressed="${mode === 'side'}">Рядом</button>
      </div>
    </div>
    ${stage}
  </section>`;
}

/**
 * One photo, large: date, angle, caption; the client edits the date / angle and
 * deletes; both sides can «Обсудить в чате».
 * @param {Photo} photo
 * @param {{ url?: string, captions?: Captions, canEdit?: boolean, canDiscuss?: boolean, discussHint?: string, backHref: string, backLabel: string,
 *   edit?: { takenOn: string, angle: string } | null, today?: string, busy?: boolean, message?: string, prevHref?: string, nextHref?: string, now?: Date }} o
 */
export function viewerHtml(photo, { url = '', captions = {}, canEdit = false, canDiscuss = false, discussHint = '', backHref, backLabel, edit = null,
  today = '', busy = false, message = '', prevHref = '', nextHref = '', now = new Date() }) {
  const cap = captionFor(photo.taken_on, captions, now);
  const editForm = canEdit && edit ? `<form class="photo-edit" data-photo-edit-form>
      <label>Дата фото<input type="date" data-photo-edit-date value="${esc(edit.takenOn)}" max="${esc(today)}"></label>
      <label>Ракурс<select data-photo-edit-angle>${ANGLES.map((a) => `<option value="${a.code}"${a.code === edit.angle ? ' selected' : ''}>${esc(a.label)}</option>`).join('')}</select></label>
      <button type="submit" class="pri"${busy ? ' disabled' : ''}>Сохранить</button>
      <button type="button" data-photo-edit-cancel>Отмена</button>
    </form>` : '';
  return `<div class="photo-viewer" data-photo-viewer="${esc(photo.id)}">
    <p><a class="btnlink" href="${esc(backHref)}">← ${esc(backLabel)}</a></p>
    <h1>${esc(photoDateText(photo.taken_on, now))} · ${esc(angleLabel(photo.angle))}</h1>
    ${cap ? `<p class="mut photo-caption" data-photo-caption>${esc(cap)}</p>` : ''}
    <figure class="photo-viewer-frame">
      ${url ? `<img class="photo-viewer-img" src="${esc(url)}" alt="${esc(`Фото ${photoDateText(photo.taken_on, now)}, ${angleLabel(photo.angle).toLowerCase()}`)}">`
        : '<span class="photo-viewer-img photo-img-wait" role="img" aria-label="Фото загружается"></span>'}
    </figure>
    <nav class="photo-viewer-steps" aria-label="Другие фото">
      ${prevHref ? `<a class="btnlink" href="${esc(prevHref)}" data-photo-prev>← Раньше</a>` : '<span></span>'}
      ${nextHref ? `<a class="btnlink" href="${esc(nextHref)}" data-photo-next>Позже →</a>` : '<span></span>'}
    </nav>
    <p class="photo-msg" data-photo-msg role="status" aria-live="polite">${esc(message)}</p>
    <div class="photo-viewer-actions">
      ${canDiscuss ? `<button type="button" class="pri" data-photo-discuss${busy ? ' disabled' : ''}>Обсудить в чате</button>` : discussHint ? `<p class="mut">${esc(discussHint)}</p>` : ''}
      ${canEdit && !edit ? `<button type="button" data-photo-edit${busy ? ' disabled' : ''}>Изменить дату или ракурс</button>
        <button type="button" class="danger" data-photo-delete${busy ? ' disabled' : ''}>Удалить фото</button>` : ''}
    </div>
    ${editForm}
  </div>`;
}

/**
 * The trainer's tile on the client card, near the top: the last photo, the
 * count, «новое». @param {ReturnType<typeof import('./progress-photos.js').tileSummary>} s
 * @param {{ href: string, thumb?: string, loading?: boolean }} o
 */
export function photoTileHtml(s, { href, thumb = '', loading = false }) {
  if (loading) return `<div class="photo-tile is-loading" data-photo-tile="loading"><span class="photo-tile-thumb photo-img-wait" aria-hidden="true"></span><span class="photo-tile-text"><b>Фотографии</b><span class="mut">Загрузка…</span></span></div>`;
  if (s.state === 'hidden') {
    return `<div class="photo-tile is-hidden" data-photo-tile="hidden"><span class="photo-tile-thumb" aria-hidden="true">🔒</span>
      <span class="photo-tile-text"><b>Фотографии</b><span class="mut">Клиент скрыл фото прогресса от тренера</span></span></div>`;
  }
  if (s.state === 'empty') {
    return `<div class="photo-tile is-empty" data-photo-tile="empty"><span class="photo-tile-thumb" aria-hidden="true">📷</span>
      <span class="photo-tile-text"><b>Фотографии</b><span class="mut">Клиент ещё не добавил фото прогресса</span></span></div>`;
  }
  const count = `${s.count} ${plural(s.count, 'фото', 'фото', 'фото')}`;
  return `<a class="photo-tile${s.isNew ? ' is-new' : ''}" href="${esc(href)}" data-photo-tile="ready">
    ${thumb ? `<img class="photo-tile-thumb" src="${esc(thumb)}" alt="" decoding="async">` : '<span class="photo-tile-thumb" aria-hidden="true">📷</span>'}
    <span class="photo-tile-text"><b>Фотографии${s.isNew ? ' <span class="photo-new" data-photo-new>новое</span>' : ''}</b>
      <span class="mut">Последнее фото: ${esc(s.lastText)} · ${esc(count)}</span></span>
    <span class="photo-tile-go" aria-hidden="true">›</span>
  </a>`;
}

/** @param {number} n @param {string} one @param {string} few @param {string} many */
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** The soft reminder on the client's home. @param {{ show: boolean, text: string }} r */
export function reminderHtml(r) {
  if (!r?.show) return '';
  return `<div class="card photo-reminder" data-photo-reminder role="note">
    <span class="photo-reminder-icon" aria-hidden="true">📷</span>
    <div><b>Фото прогресса</b><p>${esc(r.text)}</p>
      <p><a class="btnlink pri" href="#/photos">Добавить фото</a> <button type="button" data-photo-reminder-later>Позже</button></p></div>
  </div>`;
}
