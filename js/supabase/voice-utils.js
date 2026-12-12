// @ts-check
// Pure helpers for voice messages (DBA-M10). No I/O — unit tested.

export const MAX_VOICE_BYTES = 20 * 1024 * 1024; // matches bucket + DB check
export const MAX_VOICE_DURATION_MS = 10 * 60 * 1000;

/** @type {Record<string, string>} */
export const VOICE_MIME_EXT = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
};

/** Preferred MediaRecorder formats, best first (Chrome/Firefox: webm/ogg, Safari: mp4). */
export const RECORDER_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
  'audio/webm',
];

/**
 * Strip codec parameters: "audio/webm;codecs=opus" -> "audio/webm".
 * Throws for formats the bucket/DB do not accept.
 * @param {string} mime
 */
export function normalizeAudioMime(mime) {
  const base = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!VOICE_MIME_EXT[base]) throw new Error(`Unsupported voice format: ${mime || '(empty)'}`);
  return base;
}

/**
 * Storage object path required by the storage RLS policy and DB trigger:
 * <conversation_id>/<sender_id>/<uuid>.<ext>
 * @param {{ conversationId: string, senderId: string, mimeType: string, id?: string }} p
 */
export function buildVoicePath({ conversationId, senderId, mimeType, id }) {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(conversationId)) throw new Error('conversationId must be a uuid');
  if (!uuidRe.test(senderId)) throw new Error('senderId must be a uuid');
  const fileId = id ?? globalThis.crypto.randomUUID();
  return `${conversationId}/${senderId}/${fileId}.${VOICE_MIME_EXT[normalizeAudioMime(mimeType)]}`;
}

/**
 * Validate a recording before upload; returns normalised metadata.
 * @param {{ size: number, type?: string }} blob
 * @param {{ durationMs: number, mimeType?: string }} meta
 */
export function validateVoiceRecording(blob, { durationMs, mimeType }) {
  if (!blob || typeof blob.size !== 'number') throw new Error('A recorded audio Blob is required');
  if (blob.size <= 0) throw new Error('Recording is empty');
  if (blob.size > MAX_VOICE_BYTES) throw new Error('Recording is larger than 20 MB');
  const ms = Math.round(Number(durationMs));
  if (!Number.isFinite(ms) || ms < 1) throw new Error('durationMs must be a positive number');
  if (ms > MAX_VOICE_DURATION_MS) throw new Error('Recording is longer than 10 minutes');
  return { mimeType: normalizeAudioMime(mimeType || blob.type || ''), durationMs: ms, sizeBytes: blob.size };
}

/**
 * Downsample absolute amplitudes into N bars (0..100) for a waveform preview.
 * @param {ArrayLike<number>} samples  PCM samples in [-1, 1]
 * @param {number} [bars]
 * @returns {number[]}
 */
export function computeWaveform(samples, bars = 48) {
  const n = Math.max(1, Math.min(256, Math.floor(bars)));
  if (!samples || samples.length === 0) return new Array(n).fill(0);
  const step = samples.length / n;
  const out = [];
  let max = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    for (let j = start; j < end && j < samples.length; j++) peak = Math.max(peak, Math.abs(samples[j]));
    out.push(peak);
    max = Math.max(max, peak);
  }
  return out.map((v) => (max > 0 ? Math.round((v / max) * 100) : 0));
}

/** "m:ss" label for a duration. @param {number} ms */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
