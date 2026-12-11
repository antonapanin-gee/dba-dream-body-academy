// @ts-check
// Thin MediaRecorder wrapper for recording voice messages in the browser.
import { RECORDER_MIME_CANDIDATES, computeWaveform } from './voice-utils.js';

/** Pick the first audio format this browser can record. */
export function pickRecorderMimeType() {
  const MR = /** @type {any} */ (globalThis).MediaRecorder;
  if (!MR) return null;
  for (const t of RECORDER_MIME_CANDIDATES) {
    if (typeof MR.isTypeSupported !== 'function' || MR.isTypeSupported(t)) return t;
  }
  return null;
}

export class VoiceRecorder {
  constructor() {
    /** @type {any} */ this.recorder = null;
    /** @type {MediaStream | null} */ this.stream = null;
    /** @type {Blob[]} */ this.chunks = [];
    this.startedAt = 0;
  }

  async start() {
    const mimeType = pickRecorderMimeType();
    if (!mimeType) throw new Error('Voice recording is not supported in this browser');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const MR = /** @type {any} */ (globalThis).MediaRecorder;
    this.recorder = new MR(this.stream, { mimeType });
    this.chunks = [];
    this.recorder.ondataavailable = (/** @type {any} */ e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.startedAt = performance.now();
    this.recorder.start(250);
  }

  /**
   * Stop and return the recording plus metadata ready for sendVoiceMessage().
   * @returns {Promise<{ blob: Blob, durationMs: number, mimeType: string, waveform: number[] }>}
   */
  stop() {
    return new Promise((resolve, reject) => {
      if (!this.recorder) return reject(new Error('Recorder is not started'));
      this.recorder.onstop = async () => {
        const durationMs = Math.round(performance.now() - this.startedAt);
        const mimeType = this.recorder.mimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type: mimeType });
        this.stream?.getTracks().forEach((t) => t.stop());
        let waveform = [];
        try {
          const AC = /** @type {any} */ (globalThis).AudioContext || /** @type {any} */ (globalThis).webkitAudioContext;
          const ctx = new AC();
          const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
          waveform = computeWaveform(audio.getChannelData(0), 48);
          ctx.close();
        } catch {
          waveform = []; // waveform is optional
        }
        resolve({ blob, durationMs, mimeType, waveform });
      };
      this.recorder.stop();
    });
  }

  cancel() {
    try { this.recorder?.stop(); } catch { /* ignore */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.chunks = [];
  }
}
