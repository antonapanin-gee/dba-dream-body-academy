// @ts-check
// DBA-M01/M02, раунд 2, правка 6: the square crop of a profile photo in the browser.
// openAvatarCropper(file) shows a modal dialog — drag the picture (mouse, finger or
// the arrow keys), zoom with the slider (or + / −) — and resolves with a 512 × 512
// webp (jpeg where the browser cannot encode webp) Blob, or null on «Отмена» / Esc.
// The big original never leaves the device: only the small square is uploaded.
import { AVATAR_SIZE, cropSquare, dragView } from './avatar.js';

/** Decodes the file (EXIF orientation applied where the browser supports it). @param {Blob} file */
async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, /** @type {any} */ ({ imageOrientation: 'from-image' })); } catch { /* fall back */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

/** @param {any} src */
const dims = (src) => ({ width: src.naturalWidth || src.width, height: src.naturalHeight || src.height });

/**
 * Draws the chosen square into a canvas of `px` pixels.
 * @param {HTMLCanvasElement} canvas @param {any} src @param {{ zoom: number, x: number, y: number }} view @param {number} px
 */
function draw(canvas, src, view, px) {
  canvas.width = px; canvas.height = px;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const { sx, sy, size } = cropSquare(dims(src), view);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, size, size, 0, 0, px, px);
}

/** @param {HTMLCanvasElement} canvas @param {string} type @param {number} q @returns {Promise<Blob | null>} */
const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob((b) => res(b), type, q));

/**
 * The 512 × 512 square as a small file: webp, else jpeg.
 * @param {any} src @param {{ zoom: number, x: number, y: number }} view
 */
export async function renderAvatarBlob(src, view) {
  const canvas = document.createElement('canvas');
  draw(canvas, src, view, AVATAR_SIZE);
  const webp = await toBlob(canvas, 'image/webp', 0.86);
  if (webp && webp.type === 'image/webp') return webp;
  const jpeg = await toBlob(canvas, 'image/jpeg', 0.88);
  if (!jpeg) throw new Error('Не удалось подготовить фото');
  return jpeg;
}

/**
 * @param {Blob} file
 * @param {{ title?: string }} [o]
 * @returns {Promise<Blob | null>}
 */
export async function openAvatarCropper(file, { title = 'Кадрирование фото' } = {}) {
  const src = await decode(file);
  const img = dims(src);
  if (!img.width || !img.height) throw new Error('Не удалось открыть фото — выберите другое');
  const before = /** @type {HTMLElement | null} */ (document.activeElement);
  const wrap = document.createElement('div');
  wrap.className = 'avatar-crop-backdrop';
  wrap.innerHTML = `<div class="avatar-crop" role="dialog" aria-modal="true" aria-labelledby="avatar-crop-title">
    <h2 id="avatar-crop-title"></h2>
    <p class="mut avatar-crop-hint">Перетащите фото, чтобы лицо было в круге. Ползунок — приблизить.</p>
    <div class="avatar-crop-stage" tabindex="0" role="img" aria-label="Кадр фото: стрелки двигают, плюс и минус приближают">
      <canvas class="avatar-crop-canvas"></canvas><span class="avatar-crop-ring" aria-hidden="true"></span>
    </div>
    <label class="avatar-crop-zoom">Приблизить <input type="range" min="1" max="4" step="0.01" value="1" data-crop-zoom></label>
    <div class="avatar-crop-actions"><button type="button" data-crop-cancel>Отмена</button><button type="button" class="pri" data-crop-save>Сохранить фото</button></div>
  </div>`;
  /** @type {HTMLElement} */ (wrap.querySelector('#avatar-crop-title')).textContent = title;
  document.body.appendChild(wrap);
  document.body.classList.add('menu-open');
  const stage = /** @type {HTMLElement} */ (wrap.querySelector('.avatar-crop-stage'));
  const canvas = /** @type {HTMLCanvasElement} */ (wrap.querySelector('canvas'));
  const zoom = /** @type {HTMLInputElement} */ (wrap.querySelector('[data-crop-zoom]'));
  let view = { zoom: 1, x: 0, y: 0 };
  const box = () => stage.getBoundingClientRect().width || 280;
  const paint = () => draw(canvas, src, view, Math.round(box() * Math.min(2, window.devicePixelRatio || 1)));
  paint();
  stage.focus();

  /** @type {{ id: number, x: number, y: number } | null} */ let drag = null;
  stage.addEventListener('pointerdown', (e) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; stage.setPointerCapture(e.pointerId); e.preventDefault(); });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    view = dragView(img, view, e.clientX - drag.x, e.clientY - drag.y, box());
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    paint();
  });
  const end = () => { drag = null; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  const setZoom = (/** @type {number} */ z) => { view = { ...view, zoom: Math.min(4, Math.max(1, z)) }; zoom.value = String(view.zoom); paint(); };
  zoom.addEventListener('input', () => setZoom(Number(zoom.value)));
  stage.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(view.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  stage.addEventListener('keydown', (e) => {
    const step = 12;
    const move = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (move) { e.preventDefault(); view = dragView(img, view, move[0], move[1], box()); paint(); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(view.zoom + 0.1); }
    else if (e.key === '-') { e.preventDefault(); setZoom(view.zoom - 0.1); }
  });

  return new Promise((resolve) => {
    const close = (/** @type {Blob | null} */ result) => {
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      document.body.classList.remove('menu-open');
      if ('close' in src && typeof src.close === 'function') src.close();
      before?.focus?.();
      resolve(result);
    };
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Tab') {
        const items = /** @type {HTMLElement[]} */ (Array.from(wrap.querySelectorAll('[tabindex="0"], input, button')));
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    /** @type {HTMLElement} */ (wrap.querySelector('[data-crop-cancel]')).addEventListener('click', () => close(null));
    const save = /** @type {HTMLButtonElement} */ (wrap.querySelector('[data-crop-save]'));
    save.addEventListener('click', async () => {
      save.disabled = true; save.textContent = 'Готовим фото…';
      try { close(await renderAvatarBlob(src, view)); } catch { save.disabled = false; save.textContent = 'Сохранить фото'; }
    });
  });
}
