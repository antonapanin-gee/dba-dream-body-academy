// @ts-check
// DBA-M08 правка 7: shrinks a picked progress photo in the browser before upload —
// the long side at most 1600 px (never enlarged), the camera orientation applied,
// WebP (JPEG where the browser cannot encode WebP), quality lowered until it fits
// the 3 MB bucket limit. Browser-only (canvas); the pure size rule is fitWithin().
import { fitWithin, PHOTO_LONG_SIDE, PHOTO_UPLOAD_MAX_BYTES, photoFileProblem } from './progress-photos.js';

/** @param {Blob} file @returns {Promise<{ source: CanvasImageSource, width: number, height: number, close: () => void }>} */
async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch { /* fall back to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** @param {HTMLCanvasElement} canvas @param {string} type @param {number} quality @returns {Promise<Blob | null>} */
const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * @param {File | Blob} file
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function shrinkPhoto(file) {
  const problem = photoFileProblem(/** @type {any} */ (file));
  if (problem) throw new Error(problem);
  let img;
  try { img = await decode(file); } catch { throw new Error('Не удалось открыть фото — выберите другое'); }
  try {
    const { width, height } = fitWithin(img.width, img.height, PHOTO_LONG_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Не удалось обработать фото');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img.source, 0, 0, width, height);
    for (const quality of [0.86, 0.78, 0.68, 0.56]) {
      let blob = await toBlob(canvas, 'image/webp', quality);
      if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', quality);
      if (blob && blob.size <= PHOTO_UPLOAD_MAX_BYTES) return { blob, width, height };
    }
    throw new Error('Фото слишком большое — выберите другое');
  } finally {
    img.close();
  }
}
