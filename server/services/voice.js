// Cloud speech (Sarvam AI): speech-to-text and text-to-speech for all six exam languages.
// Server side only, so the API key never reaches a browser. When SARVAM_API_KEY is not set the service is
// disabled and the exam page uses the browser's own speech, exactly as before.
//
// Integrity: speech-to-text is plain transcription ("transcribe" mode). No translation, no rewriting, no AI
// clean-up. The only change made to the transcript is removing punctuation the service adds by itself,
// because in this app the student decides punctuation ("Hey, full stop").
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.sarvam.ai';
export const CLOUD_LANGS = ['en-IN', 'ta-IN', 'hi-IN', 'bn-IN', 'te-IN', 'mr-IN'];

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Remove punctuation the speech service inserts on its own (keeps decimal points like 3.5). */
export function stripAutoPunctuation(text) {
  return String(text || '')
    .replace(/(?<!\d)[.](?!\d)|[,?!।॥]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createVoiceService({ apiKey, dataDir, ttsModel, ttsSpeaker, sttModel, fetchImpl = fetch }) {
  const enabled = Boolean(apiKey);
  const cacheDir = dataDir ? path.join(dataDir, 'tts-cache') : null;
  if (enabled && cacheDir) fs.mkdirSync(cacheDir, { recursive: true });

  async function call(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        ...init,
        headers: { ...init.headers, 'api-subscription-key': apiKey },
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = data?.error?.message || `status ${res.status}`;
        console.warn(`[voice] Sarvam ${url.split('/').pop()} failed: ${detail}`);
        // 403 = bad key, 429 = quota/rate limit: report as "service unavailable" so the page falls back.
        throw fail(res.status === 400 ? 400 : 503, 'The speech service is not available right now.');
      }
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw fail(504, 'The speech service took too long.');
      if (e.status) throw e;
      throw fail(503, 'The speech service could not be reached.');
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled,
    status() {
      return { enabled, provider: enabled ? 'sarvam' : null, languages: enabled ? CLOUD_LANGS : [] };
    },

    /** Text → MP3 audio (Buffer). Results are cached on disk: questions are read many times. */
    async tts({ text, lang, pace = 1 }) {
      if (!enabled) throw fail(501, 'Cloud voice is not configured.');
      if (!CLOUD_LANGS.includes(lang)) throw fail(400, 'Unsupported language.');
      const clean = String(text || '').trim().slice(0, 2500);
      if (!clean) throw fail(400, 'Nothing to read.');
      const p = Math.round(Math.min(2, Math.max(0.5, Number(pace) || 1)) * 10) / 10;
      const key = crypto.createHash('sha256').update(`${ttsModel}|${ttsSpeaker}|${lang}|${p}|${clean}`).digest('hex');
      const file = cacheDir && path.join(cacheDir, `${key}.mp3`);
      if (file && fs.existsSync(file)) return fs.readFileSync(file);

      const data = await call(
        `${API}/text-to-speech`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: clean,
            language_code: lang,
            model: ttsModel,
            speaker: ttsSpeaker,
            pace: p,
            speech_sample_rate: 24000,
            output_audio_codec: 'mp3',
          }),
        },
        30000,
      );
      const audio = Buffer.concat((data?.audios || []).map((a) => Buffer.from(a, 'base64')));
      if (!audio.length) throw fail(503, 'The speech service returned no audio.');
      if (file) fs.writeFile(file, audio, () => {});
      return audio;
    },

    /** Audio (WAV, max 30 s) → { text, lang }. */
    async stt({ audio, mime = 'audio/wav', lang }) {
      if (!enabled) throw fail(501, 'Cloud voice is not configured.');
      if (!audio?.length) throw fail(400, 'No audio received.');
      const fd = new FormData();
      fd.append('file', new Blob([audio], { type: mime }), mime.includes('webm') ? 'speech.webm' : 'speech.wav');
      fd.append('model', sttModel);
      fd.append('mode', 'transcribe');
      fd.append('language_code', CLOUD_LANGS.includes(lang) ? lang : 'unknown');
      const data = await call(`${API}/speech-to-text`, { method: 'POST', body: fd }, 30000);
      return { text: stripAutoPunctuation(data?.transcript), lang: data?.language_code || lang };
    },
  };
}
