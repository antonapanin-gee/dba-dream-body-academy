// @ts-check
// Раунд 4, этап 2, пункт 3 (v1.22.0, флаг exerciseDemoVideo): «Видео-пример» — how the exercise is done,
// as a link. YouTube (played from youtube-nocookie.com), Vimeo, Rutube and Google Drive play inside the
// exercise screen; any other https link opens in a new tab. Pure: no I/O; all values escaped.
import { esc } from './catalogue-cards.js';

export const VIDEO_URL_MAX = 500;

/**
 * @typedef {{ kind: 'youtube' | 'vimeo' | 'rutube' | 'drive' | 'link', url: string, embed: string | null, label: string }} VideoLink
 */

/**
 * A link the trainer typed → what the app can do with it; null when it is not an https link.
 * @param {unknown} raw @returns {VideoLink | null}
 */
export function videoLink(raw) {
  const text = String(raw ?? '').trim();
  if (!text || text.length > VIDEO_URL_MAX || /\s/.test(text)) return null;
  /** @type {URL} */
  let u;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol !== 'https:' || !u.hostname) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const id = (/** @type {string | null | undefined} */ v, /** @type {RegExp} */ re) => (v && re.test(v) ? v : null);
  const yt = /^[A-Za-z0-9_-]{11}$/;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    const v = host === 'youtu.be' ? id(parts[0], yt)
      : parts[0] === 'watch' || !parts.length ? id(u.searchParams.get('v'), yt)
        : ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? id(parts[1], yt) : null;
    if (v) return { kind: 'youtube', url: text, embed: `https://www.youtube-nocookie.com/embed/${v}?rel=0`, label: 'YouTube' };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = parts.find((p) => /^\d{5,12}$/.test(p));
    if (v) return { kind: 'vimeo', url: text, embed: `https://player.vimeo.com/video/${v}?dnt=1`, label: 'Vimeo' };
  }
  if (host === 'rutube.ru') {
    const v = parts.find((p) => /^[0-9a-f]{32}$/i.test(p));
    if (v) return { kind: 'rutube', url: text, embed: `https://rutube.ru/play/embed/${v.toLowerCase()}`, label: 'Rutube' };
  }
  if (host === 'drive.google.com' && parts[0] === 'file' && parts[1] === 'd') {
    const v = id(parts[2], /^[A-Za-z0-9_-]{10,100}$/);
    if (v) return { kind: 'drive', url: text, embed: `https://drive.google.com/file/d/${v}/preview`, label: 'Google Диск' };
  }
  return { kind: 'link', url: text, embed: null, label: host };
}

/**
 * The constructor's check of a typed link: '' when empty or fine, otherwise the message.
 * @param {unknown} raw
 */
export function videoUrlProblem(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (text.length > VIDEO_URL_MAX) return `Ссылка на видео — не больше ${VIDEO_URL_MAX} символов`;
  return videoLink(text) ? '' : 'Ссылка на видео должна начинаться с https:// — например, https://youtu.be/…';
}

/**
 * The link the client sees: the workout's own, else the catalogue exercise's.
 * @param {{ video_url?: string | null, catalogue_video_url?: string | null }} ex
 */
export function exerciseVideoUrl(ex) {
  return (videoLink(ex?.video_url) ? ex.video_url : videoLink(ex?.catalogue_video_url) ? ex.catalogue_video_url : '') || '';
}

/**
 * «▶ Как выполнять» on the exercise screen: a button that opens the player in place (embeddable
 * services) or a link to a new tab (anything else). '' when there is no usable link.
 * @param {string | null | undefined} url @param {{ open?: boolean, id?: string }} [p]
 */
export function demoVideoHtml(url, { open = false, id = '' } = {}) {
  const v = videoLink(url);
  if (!v) return '';
  if (!v.embed) {
    return `<p class="ex-video" data-ex-video="link"><a class="btnlink" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer nofollow">▶ Как выполнять</a>`
      + ` <span class="mut">откроется ${esc(v.label)}</span></p>`;
  }
  const btn = `<button type="button" class="ex-video-btn" data-ex-video-toggle="${esc(id)}" onclick="toggleExVideo('${esc(id)}')" aria-expanded="${open ? 'true' : 'false'}">${open ? '✕ Скрыть видео' : '▶ Как выполнять'}</button>`;
  const player = open
    ? `<div class="ex-video-frame"><iframe src="${esc(v.embed)}" title="Как выполнять — видео (${esc(v.label)})" loading="lazy"`
      + ' allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"'
      + ' sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"></iframe></div>'
      + `<p class="mut ex-video-src">Видео: ${esc(v.label)} · <a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer nofollow">открыть отдельно</a></p>`
    : '';
  return `<div class="ex-video" data-ex-video="${esc(v.kind)}">${btn}${player}</div>`;
}

/**
 * The small «▶ Видео» link on a catalogue card. @param {string | null | undefined} url
 */
export function cardVideoLinkHtml(url) {
  const v = videoLink(url);
  return v ? `<a class="dba-video-link" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer nofollow" data-card-video>▶ Видео-пример</a>` : '';
}

/**
 * The inline editor of an own exercise's link (inside its card).
 * @param {{ id: string, name: string, video_url?: string | null }} ex @param {{ busy?: boolean, error?: string }} [p]
 */
export function videoEditorHtml(ex, p = {}) {
  return `<form class="dba-video-edit" data-video-edit="${esc(ex.id)}">`
    + `<label>Видео-пример: ${esc(ex.name)}<input type="url" name="video_url" inputmode="url" maxlength="${VIDEO_URL_MAX}" value="${esc(ex.video_url || '')}"`
    + ' placeholder="https://youtu.be/… — YouTube, Vimeo, Rutube, Google Диск"></label>'
    + `<p class="dba-own-msg" role="alert">${esc(p.error || '')}</p>`
    + `<div class="dba-build-actions"><button class="pri" type="submit"${p.busy ? ' disabled' : ''}>Сохранить ссылку</button>`
    + '<button type="button" data-video-cancel>Отмена</button></div></form>';
}
