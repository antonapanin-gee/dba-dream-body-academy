// @ts-check
// DBA-M01/M02, раунд 2, правка 6 (owner-approved 2026-12-19): the profile photo.
// The page crops the photo square and shrinks it to 512 × 512 (avatar-crop.js);
// this module checks the file, uploads it to the public `avatars` bucket
// (<user id>/<random>.<ext>), points profiles.avatar_url at it and removes the
// previous object. Everywhere a name is shown, avatarHtml() draws the photo or
// a circle with the initials. Errors are thrown with Russian messages.
import { unwrap } from './client.js';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const AVATAR_SIZE = 512;

/** @param {unknown} v */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

/**
 * Russian message for a file that cannot be an avatar, or ''.
 * @param {{ type?: string, size?: number } | null | undefined} file
 */
export function avatarFileProblem(file) {
  if (!file) return 'Выберите фото';
  if (!AVATAR_TYPES.includes(String(file.type || '').toLowerCase())) return 'Подойдёт фото в формате JPG, PNG или WebP';
  if (!(Number(file.size) > 0)) return 'Файл пустой — выберите другое фото';
  if (Number(file.size) > AVATAR_MAX_BYTES) return 'Фото больше 5 МБ — выберите поменьше';
  return '';
}

/**
 * The square of the source image to draw: `zoom` ≥ 1 (1 = the largest square
 * that fits), `x` / `y` from -1 to 1 move it across the free room (0 = centre).
 * @param {{ width: number, height: number }} img
 * @param {{ zoom?: number, x?: number, y?: number }} [view]
 * @returns {{ sx: number, sy: number, size: number }}
 */
export function cropSquare(img, { zoom = 1, x = 0, y = 0 } = {}) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));
  const z = clamp(zoom, 1, 4);
  const size = Math.min(img.width, img.height) / z;
  const roomX = img.width - size, roomY = img.height - size;
  return { sx: (roomX / 2) * (1 + clamp(x, -1, 1)), sy: (roomY / 2) * (1 + clamp(y, -1, 1)), size };
}

/**
 * A drag of `dx` / `dy` screen pixels on a `box`-pixel square preview turns into
 * the new x / y of cropSquare (dragging the picture right shows more of its left).
 * @param {{ width: number, height: number }} img @param {{ zoom: number, x: number, y: number }} view
 * @param {number} dx @param {number} dy @param {number} box
 */
export function dragView(img, view, dx, dy, box) {
  const { size } = cropSquare(img, view);
  const perPx = size / box;
  const roomX = img.width - size, roomY = img.height - size;
  const nx = roomX > 0 ? view.x - (2 * dx * perPx) / roomX : 0;
  const ny = roomY > 0 ? view.y - (2 * dy * perPx) / roomY : 0;
  return { ...view, x: Math.min(1, Math.max(-1, nx)), y: Math.min(1, Math.max(-1, ny)) };
}

/** Up to two initials of a name («Анна Петрова» → «АП»), «?» without a name. @param {unknown} name */
export function initials(name) {
  const words = String(name ?? '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/[\s-]+/).filter(Boolean);
  if (!words.length) return '?';
  const pick = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return pick.map((w) => w[0]).join('').toUpperCase();
}

const TONES = ['#e3f0c8', '#dbeafe', '#fde7d4', '#ede4fb', '#d9f2ec', '#fbe1e7'];
/** A stable soft background for the initials of a name. @param {unknown} name */
export function avatarTone(name) {
  let h = 0;
  for (const ch of String(name ?? '')) h = (h * 31 + (ch.codePointAt(0) || 0)) >>> 0;
  return TONES[h % TONES.length];
}

/** Only http(s) links are drawn. @param {unknown} url */
export function safeAvatarUrl(url) {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) && s.length <= 1024 ? s : '';
}

/**
 * The avatar next to a name: the photo, or the initials on a soft circle.
 * Decorative (alt=""): the name is always printed beside it.
 * @param {{ name?: string | null, url?: string | null, size?: number, cls?: string }} p
 */
export function avatarHtml({ name = '', url = '', size = 40, cls = '' }) {
  const src = safeAvatarUrl(url);
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px`;
  const klass = `dba-avatar${cls ? ` ${cls}` : ''}`;
  if (src) return `<span class="${klass}" data-avatar="photo" style="${style}" aria-hidden="true"><img src="${esc(src)}" alt="" loading="lazy" decoding="async" width="${size}" height="${size}"></span>`;
  return `<span class="${klass}" data-avatar="initials" style="${style};background:${avatarTone(name)}" aria-hidden="true">${esc(initials(name))}</span>`;
}

/**
 * The object path of an avatar URL of this project's bucket, if it is in the
 * user's own folder; else '' (an outside link is never removed).
 * @param {unknown} url @param {string} userId
 */
export function avatarPathFromUrl(url, userId) {
  const m = /\/storage\/v1\/object\/public\/avatars\/([^?#]+)/.exec(String(url ?? ''));
  if (!m) return '';
  const path = decodeURIComponent(m[1]);
  return userId && path.startsWith(`${userId}/`) && !path.includes('..') ? path : '';
}

/** @param {string} type */
const extOf = (type) => ({ 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' })[type] || 'jpg';

/** @param {any} sb */
async function me(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('Войдите, чтобы изменить фото');
  return user;
}

/** Russian message for a Storage / database error. @param {any} err */
export function avatarErrorMessage(err) {
  const m = String(err?.message || err || '');
  if (/payload too large|exceeded the maximum|too large/i.test(m)) return 'Фото слишком большое — выберите другое';
  if (/mime|invalid.*type/i.test(m)) return 'Подойдёт фото в формате JPG, PNG или WebP';
  if (/row-level security|unauthori[sz]ed|403/i.test(m)) return 'Нет доступа: войдите заново и повторите';
  if (/fetch|network/i.test(m)) return 'Нет связи с сервером — проверьте интернет и повторите';
  return m ? `Не удалось сохранить фото: ${m}` : 'Не удалось сохранить фото';
}

/**
 * Uploads the cropped 512 × 512 picture, saves it as the avatar and removes the
 * previous one. Returns the new public URL.
 * @param {any} sb @param {Blob} blob @param {{ oldUrl?: string | null }} [o]
 */
export async function uploadAvatar(sb, blob, { oldUrl = '' } = {}) {
  const problem = avatarFileProblem({ type: blob?.type, size: blob?.size });
  if (problem) throw new Error(problem);
  const user = await me(sb);
  const rand = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const path = `${user.id}/${rand}.${extOf(blob.type)}`;
  const bucket = sb.storage.from(AVATAR_BUCKET);
  const { error } = await bucket.upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
  if (error) throw new Error(avatarErrorMessage(error));
  const url = bucket.getPublicUrl(path)?.data?.publicUrl || '';
  try {
    unwrap(await sb.from('profiles').update({ avatar_url: url }).eq('id', user.id).select('avatar_url').single());
  } catch (err) {
    await bucket.remove([path]).catch(() => null);
    throw new Error(avatarErrorMessage(err));
  }
  const old = avatarPathFromUrl(oldUrl, user.id);
  if (old && old !== path) await bucket.remove([old]).catch(() => null);
  return url;
}

/**
 * «Удалить фото»: avatar_url = null (initials everywhere) and the object removed.
 * @param {any} sb @param {{ url?: string | null }} [o]
 */
export async function removeAvatar(sb, { url = '' } = {}) {
  const user = await me(sb);
  try {
    unwrap(await sb.from('profiles').update({ avatar_url: null }).eq('id', user.id).select('avatar_url').single());
  } catch (err) { throw new Error(avatarErrorMessage(err)); }
  const path = avatarPathFromUrl(url, user.id);
  if (path) await sb.storage.from(AVATAR_BUCKET).remove([path]).catch(() => null);
  return null;
}
