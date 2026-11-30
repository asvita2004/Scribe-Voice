// Speech: recognition and text-to-speech. Uses the cloud service (Sarvam, through our server) when the
// server has it switched on, otherwise the browser's own Web Speech API and speechSynthesis.
// "Exact mode": recognised text is passed on word for word. Nothing here edits it.
import { scriptRuns } from './languages.js';

const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
// `let` exports are live: they change when configureCloudVoice() switches the cloud service on.
export let recognitionSupported = Boolean(SR);
export let synthesisSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

const cloud = { token: null, tts: false, stt: false, langs: [] };

/** Switch on cloud speech for this exam page (the server says whether it is available). */
export function configureCloudVoice({ token, enabled, languages = [] } = {}) {
  if (!enabled || !token) return;
  const canCapture =
    typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof window.AudioWorkletNode === 'function';
  Object.assign(cloud, { token, tts: true, stt: canCapture, langs: languages });
  synthesisSupported = true;
  if (canCapture) recognitionSupported = true;
}
export const cloudVoiceActive = () => cloud.tts;
const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

export const RECOGNITION_ERRORS = {
  'mic-denied': 'Microphone permission was denied. Allow the microphone for this site in the browser settings, then reload.',
  'no-mic': 'No microphone was found. Plug in earphones with a mic and try again.',
  network: 'Speech recognition needs an internet connection. Trying again…',
  'lang-unsupported': 'This browser cannot recognise speech in the chosen language.',
  unsupported: 'This browser does not support speech recognition. Please open the exam in Google Chrome.',
  'start-failed': 'Could not start the microphone. Tap the speak button again.',
  insecure: 'The microphone only works on a secure (https) address or on localhost.',
  'cloud-down': 'The online speech service is not responding, so the browser’s own speech recognition is being used for now.',
};

/**
 * Wraps SpeechRecognition with: auto-restart (Chrome stops after silence), back-off on repeated failures,
 * suspend/resume around text-to-speech (so the app never transcribes its own voice), and clear states.
 * States: 'idle' | 'starting' | 'listening' | 'error'
 */
class BrowserRecognizer {
  constructor({ lang, onFinal, onInterim, onState, onError }) {
    this.lang = lang;
    this.onFinal = onFinal || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.wanted = false;
    this.suspended = false;
    this.rec = null;
    this.failures = 0;
    this.restartTimer = null;
    this.state = 'idle';
  }

  get supported() {
    return recognitionSupported;
  }

  setState(s) {
    if (s !== this.state) {
      this.state = s;
      this.onState(s);
    }
  }

  start() {
    if (!SR) {
      this.onError('unsupported');
      return false;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      this.onError('insecure');
      return false;
    }
    this.wanted = true;
    this.failures = 0;
    this.spawn();
    return true;
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.restartTimer);
    if (this.rec) this.rec.stop(); // stop() (not abort) delivers any final words still pending
    else this.setState('idle');
  }

  /** Pause listening while the app is speaking. */
  suspend() {
    this.suspended = true;
    clearTimeout(this.restartTimer);
    if (this.rec) this.rec.abort();
  }

  resume() {
    this.suspended = false;
    if (this.wanted) this.spawn();
  }

  setLang(lang) {
    if (lang === this.lang) return;
    this.lang = lang;
    // stop() (not abort) so words already spoken are still delivered; onend restarts in the new language.
    if (this.rec) this.rec.stop();
  }

  spawn() {
    if (this.rec || !this.wanted || this.suspended) return;
    const r = new SR();
    r.lang = this.lang;
    // Android Chrome repeats earlier text when continuous=true, so use short sessions there.
    r.continuous = !isAndroid;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let gotResult = false;
    const startedAt = Date.now();

    r.onstart = () => this.setState('listening');
    r.onresult = (e) => {
      gotResult = true;
      this.failures = 0;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const t = res[0].transcript;
        // Each result is reported with the language it was recognised in.
        if (res.isFinal) {
          if (t.trim()) this.onFinal(t.trim(), res[0].confidence, r.lang);
        } else interim += t;
      }
      this.onInterim(interim.trim(), r.lang);
    };
    r.onerror = (e) => {
      switch (e.error) {
        case 'not-allowed':
        case 'service-not-allowed':
          this.wanted = false;
          this.setState('error');
          this.onError('mic-denied');
          break;
        case 'audio-capture':
          this.wanted = false;
          this.setState('error');
          this.onError('no-mic');
          break;
        case 'language-not-supported':
          this.wanted = false;
          this.setState('error');
          this.onError('lang-unsupported');
          break;
        case 'network':
          this.failures += 2;
          this.onError('network');
          break;
        default: // 'no-speech', 'aborted' – normal, restart quietly
          break;
      }
    };
    r.onend = () => {
      this.rec = null;
      this.onInterim('');
      if (this.wanted && !this.suspended) {
        if (!gotResult && Date.now() - startedAt < 1500) this.failures++;
        const delay = Math.min(8000, this.failures > 2 ? 300 * 2 ** (this.failures - 2) : 150);
        this.setState('starting');
        this.restartTimer = setTimeout(() => this.spawn(), delay);
      } else if (this.state !== 'error') {
        this.setState(this.suspended && this.wanted ? 'starting' : 'idle');
      }
    };

    try {
      this.setState('starting');
      r.start();
      this.rec = r;
    } catch {
      this.rec = null;
      this.setState('error');
      this.onError('start-failed');
    }
  }
}


// ---------------------------------------------------------------- cloud speech (Sarvam, via our server)

/** Picks the engine: cloud recognition when the server has it switched on, otherwise the browser's own. */
export class Recognizer {
  constructor(opts) {
    // A constructor may return a different object: callers keep using `new Recognizer(...)`.
    return cloud.stt && cloud.langs.includes(opts.lang) ? new CloudRecognizer(opts) : new BrowserRecognizer(opts);
  }
}

const VAD = {
  minThreshold: 0.012, // quietest sound counted as speech (RMS, 0–1)
  startMs: 120, // this much speech starts an utterance
  endSilenceMs: 800, // this much silence ends it
  prerollMs: 300, // audio kept from just before speech started
  maxMs: 25000, // the service accepts up to 30 s per request
  minSpeechMs: 250, // shorter sounds (a click, a cough) are ignored
};

/**
 * Same interface as BrowserRecognizer, but the audio is sent to our server, which asks Sarvam.
 * The microphone is read through an AudioWorklet; a simple voice-activity detector cuts the audio into
 * utterances at pauses, and each utterance is transcribed and delivered in order through onFinal.
 * If the service fails three times in a row, it switches to the browser's own recognition (when available).
 */
class CloudRecognizer {
  constructor({ lang, onFinal, onInterim, onState, onError }) {
    this.lang = lang;
    this.onFinal = onFinal || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this._wanted = false;
    this.suspended = false;
    this.state = 'idle';
    this.failures = 0;
    this.queue = Promise.resolve();
    this.fb = null; // browser fallback after repeated failures
    this.ctx = null;
    this.opening = null;
    this.noise = 0.005;
    this.ignoreUntil = 0;
    this.reset();
  }

  get supported() {
    return true;
  }
  get wanted() {
    return this.fb ? this.fb.wanted : this._wanted;
  }

  setState(s) {
    if (s !== this.state) {
      this.state = s;
      this.onState(s);
    }
  }

  reset() {
    this.utter = null; // Float32 16 kHz chunks of the current utterance, or null when not in speech
    this.utterLang = this.lang;
    this.preroll = [];
    this.speechMs = 0;
    this.silenceMs = 0;
    this.voicedMs = 0;
    this.utterMs = 0;
  }

  start() {
    if (this.fb) return this.fb.start();
    if (window.isSecureContext === false) {
      this.onError('insecure');
      return false;
    }
    this._wanted = true;
    this.failures = 0;
    this.open();
    return true;
  }

  stop() {
    if (this.fb) return this.fb.stop();
    this._wanted = false;
    this.finish(); // like the browser engine, deliver words already spoken
    this.setState('idle');
  }

  /** Stop and release the microphone (this recognizer will not be used again). */
  dispose() {
    this.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  suspend() {
    if (this.fb) return this.fb.suspend();
    this.suspended = true;
    this.reset(); // never transcribe the app's own voice
    if (this._wanted) this.setState('starting');
  }

  resume() {
    if (this.fb) return this.fb.resume();
    this.suspended = false;
    this.ignoreUntil = performance.now() + 250; // tail of the app's voice
    if (this._wanted) this.open();
  }

  setLang(lang) {
    if (this.fb) return this.fb.setLang(lang);
    if (lang === this.lang) return;
    this.finish(); // words already spoken are transcribed in the language they were spoken in
    this.lang = lang;
  }

  async open() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if (!this.suspended) this.setState('listening');
      return;
    }
    if (this.opening) return this.opening;
    this.setState('starting');
    this.opening = (async () => {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (e) {
        this._wanted = false;
        this.setState('error');
        this.onError(e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? 'no-mic' : 'mic-denied');
        return;
      }
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        await ctx.audioWorklet.addModule('/js/pcm-worklet.js');
        const src = ctx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(ctx, 'pcm-capture');
        const mute = ctx.createGain();
        mute.gain.value = 0;
        src.connect(node).connect(mute).connect(ctx.destination); // keeps the worklet running, silently
        node.port.onmessage = (e) => this.onFrame(e.data, ctx.sampleRate);
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        this.ctx = ctx;
        this.stream = stream;
      } catch {
        stream.getTracks().forEach((t) => t.stop());
        this._wanted = false;
        this.setState('error');
        this.onError('start-failed');
        return;
      }
      if (this._wanted && !this.suspended) this.setState('listening');
    })();
    await this.opening;
    this.opening = null;
  }

  onFrame(input, rate) {
    if (!this._wanted || this.suspended || this.fb) return;
    if (performance.now() < this.ignoreUntil) return;
    this.feed(downsample(input, rate, 16000));
  }

  /** Voice-activity detection on one 16 kHz frame. */
  feed(frame) {
    const ms = (frame.length / 16000) * 1000;
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    const threshold = Math.max(VAD.minThreshold, this.noise * 3);
    const loud = rms > threshold;

    if (!this.utter) {
      if (!loud) this.noise = this.noise * 0.95 + rms * 0.05; // follow the room's background noise
      this.preroll.push(frame);
      let pre = this.preroll.length * ms;
      while (pre > VAD.prerollMs + VAD.startMs) {
        this.preroll.shift();
        pre -= ms;
      }
      this.speechMs = loud ? this.speechMs + ms : 0;
      if (this.speechMs >= VAD.startMs) {
        this.utter = this.preroll;
        this.utterLang = this.lang;
        this.preroll = [];
        this.utterMs = this.utter.length * ms;
        this.voicedMs = this.speechMs;
        this.silenceMs = 0;
      }
      return;
    }

    this.utter.push(frame);
    this.utterMs += ms;
    if (loud) {
      this.voicedMs += ms;
      this.silenceMs = 0;
    } else {
      this.silenceMs += ms;
    }
    if (this.silenceMs >= VAD.endSilenceMs || this.utterMs >= VAD.maxMs) this.finish();
  }

  /** Close the current utterance (if any) and send it for transcription. */
  finish() {
    const chunks = this.utter;
    const enough = chunks && this.voicedMs >= VAD.minSpeechMs;
    const lang = this.utterLang;
    this.reset();
    if (!enough) return;
    const wav = encodeWav(chunks, 16000);
    this.queue = this.queue.then(() => this.transcribe(wav, lang));
  }

  async transcribe(wav, lang) {
    let res;
    try {
      res = await fetch(`/api/student/voice/stt?lang=${encodeURIComponent(lang)}`, {
        method: 'POST',
        headers: { 'X-PE': '1', 'X-Exam-Token': cloud.token, 'Content-Type': 'audio/wav' },
        body: wav,
      });
    } catch {
      res = null;
    }
    if (res?.ok) {
      this.failures = 0;
      const data = await res.json().catch(() => ({}));
      if (data.text) this.onFinal(data.text, 1, lang);
      return;
    }
    if (res && res.status < 500 && res.status !== 429) return; // a bad clip: skip it
    this.failures++;
    this.onError('network');
    if (this.failures >= 3) this.fallBack();
  }

  /** The cloud service is down: carry on with the browser's own recognition if this browser has one. */
  fallBack() {
    if (this.fb || !SR) return;
    this.fb = new BrowserRecognizer({
      lang: this.lang,
      onFinal: this.onFinal,
      onInterim: this.onInterim,
      onState: (s) => {
        this.state = s;
        this.onState(s);
      },
      onError: this.onError,
    });
    this.onError('cloud-down');
    const wasWanted = this._wanted;
    this._wanted = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    if (wasWanted) {
      this.fb.start();
      if (this.suspended) this.fb.suspend();
    }
  }
}

function downsample(input, from, to) {
  if (from === to) return Float32Array.from(input);
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += input[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

/** 16-bit mono WAV from Float32 chunks. */
export function encodeWav(chunks, rate) {
  const n = chunks.reduce((t, c) => t + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

const normLang = (l) => String(l || '').replace('_', '-').toLowerCase();

/** Text-to-speech with per-language voice selection and an honest "no voice" result. */
export class Speaker {
  constructor() {
    this.synth = synthesisSupported ? window.speechSynthesis : null;
    this.rate = 1;
    this.voices = [];
    this.generation = 0;
    this.speaking = false;
    if (this.synth) {
      this.loadVoices();
      this.synth.addEventListener?.('voiceschanged', () => this.loadVoices());
    }
  }

  loadVoices() {
    this.voices = this.synth.getVoices();
  }

  /** Voices load asynchronously in Chrome; wait briefly for them. */
  async ready(timeoutMs = 2000) {
    if (!this.synth) return;
    const t0 = Date.now();
    while (!this.voices.length && Date.now() - t0 < timeoutMs) {
      await new Promise((r) => setTimeout(r, 100));
      this.loadVoices();
    }
  }

  /** Best voice for a BCP-47 language (exact region first, then same language). */
  findVoice(lang) {
    const want = normLang(lang);
    const base = want.split('-')[0];
    const exact = this.voices.filter((v) => normLang(v.lang) === want);
    const sameLang = this.voices.filter((v) => normLang(v.lang).split('-')[0] === base);
    const pick = (list) => list.find((v) => /google/i.test(v.name)) || list.find((v) => v.localService) || list[0];
    return pick(exact) || pick(sameLang) || null;
  }

  /**
   * hasVoice: true / false, or null when the browser reports no voice list at all
   * (some Android builds) – then we try anyway and let the system pick.
   */
  hasVoice(lang) {
    if (this.cloudFor(lang)) return true;
    if (!this.synth) return false;
    if (!this.voices.length) return null;
    return Boolean(this.findVoice(lang));
  }

  cancel() {
    this.generation++;
    this.stopAudio?.();
    if (this.synth) this.synth.cancel();
    this.speaking = false;
  }

  /**
   * Speak text. Resolves { ok, reason }. Uses the cloud voice when the server has one for this language,
   * otherwise (or if the cloud fails) the browser's voice. Never reads with a voice of another language.
   */
  async speak(text, opts = {}) {
    const lang = opts.lang || 'en-IN';
    if (this.cloudFor(lang)) {
      const res = await this.speakCloud(text, { ...opts, lang });
      if (res.reason !== 'cloud-failed') return res;
      this.cloudDownUntil = Date.now() + 60000; // try the cloud again in a minute
      if (!this.findVoice(lang) && this.voices.length) return { ok: false, reason: 'no-voice' };
    }
    return this.speakBrowser(text, opts);
  }

  cloudFor(lang) {
    return cloud.tts && cloud.langs.includes(lang) && Date.now() > (this.cloudDownUntil || 0);
  }

  /** Cloud voice: each sentence group is fetched as MP3 (the next one while the current one plays). */
  async speakCloud(text, { lang, rate, onBoundary } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: true };
    this.cancel();
    const gen = this.generation;
    const chunks = splitForSpeech(clean, 400);
    const pace = rate ?? this.rate;
    const get = (part) =>
      fetch('/api/student/voice/tts', {
        method: 'POST',
        headers: { 'X-PE': '1', 'X-Exam-Token': cloud.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: part, lang, pace }),
      }).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));

    this.speaking = true;
    let pending = get(chunks[0].text);
    for (let i = 0; i < chunks.length; i++) {
      let blob;
      try {
        blob = await pending;
      } catch {
        if (gen !== this.generation) return { ok: false, reason: 'cancelled' };
        this.speaking = false;
        return { ok: false, reason: 'cloud-failed' };
      }
      if (gen !== this.generation) return { ok: false, reason: 'cancelled' };
      if (i + 1 < chunks.length) pending = get(chunks[i + 1].text);
      const chunk = chunks[i];
      onBoundary?.(chunk.offset);
      // The word being spoken ≈ the same fraction of the text as of the audio (snapped to a word start).
      const onTime = onBoundary
        ? (fraction) => {
            const at = Math.min(chunk.text.length - 1, Math.floor(fraction * chunk.text.length));
            const start = chunk.text.lastIndexOf(' ', at) + 1;
            onBoundary(chunk.offset + start);
          }
        : null;
      const result = await this.play(blob, onTime);
      if (gen !== this.generation || result === 'cancelled') return { ok: false, reason: 'cancelled' };
      if (result === 'not-allowed') {
        this.speaking = false;
        return { ok: false, reason: 'not-allowed' };
      }
    }
    this.speaking = false;
    return { ok: true };
  }

  /** Play one audio clip. Resolves 'ok' | 'not-allowed' | 'error' | 'cancelled'. */
  play(blob, onTime) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      const done = (r) => {
        if (this.stopAudio !== stop) return;
        this.stopAudio = null;
        URL.revokeObjectURL(url);
        resolve(r);
      };
      const stop = () => {
        audio.pause();
        done('cancelled');
      };
      this.stopAudio = stop;
      audio.onended = () => done('ok');
      if (onTime) {
        let last = -1;
        const tick = () => {
          if (this.stopAudio !== stop || audio.ended) return;
          if (audio.duration > 0 && Number.isFinite(audio.duration)) {
            const f = audio.currentTime / audio.duration;
            if (Math.abs(f - last) > 0.005) {
              last = f;
              onTime(f);
            }
          }
          requestAnimationFrame(tick);
        };
        audio.addEventListener('playing', () => requestAnimationFrame(tick), { once: true });
      }
      audio.onerror = () => done('error');
      audio.play().catch((e) => done(e?.name === 'NotAllowedError' ? 'not-allowed' : 'error'));
    });
  }

  /** Browser voice (speechSynthesis). */
  speakBrowser(text, { lang = 'en-IN', rate, onBoundary } = {}) {
    if (!this.synth) return Promise.resolve({ ok: false, reason: 'unsupported' });
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve({ ok: true });
    const voice = this.findVoice(lang);
    if (!voice && this.voices.length) return Promise.resolve({ ok: false, reason: 'no-voice' });

    this.cancel();
    const gen = this.generation;
    const chunks = splitForSpeech(clean);
    this.speaking = true;

    return new Promise((resolve) => {
      let i = 0;
      const next = () => {
        if (gen !== this.generation) return resolve({ ok: false, reason: 'cancelled' });
        if (i >= chunks.length) {
          this.speaking = false;
          return resolve({ ok: true });
        }
        const { text: part, offset } = chunks[i++];
        const u = new SpeechSynthesisUtterance(part);
        try {
          if (voice) u.voice = voice;
        } catch {
          /* unusual voice object – fall back to the lang code */
        }
        u.lang = voice ? voice.lang : lang;
        u.rate = rate ?? this.rate;
        let done = false;
        // Chrome sometimes never fires onend; don't hang forever.
        const guard = setTimeout(() => finish(), 4000 + part.length * 150 / u.rate);
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          next();
        };
        u.onend = finish;
        u.onerror = (e) => {
          if (e.error === 'interrupted' || e.error === 'canceled') {
            done = true;
            clearTimeout(guard);
            this.speaking = false;
            return resolve({ ok: false, reason: 'cancelled' });
          }
          if (e.error === 'not-allowed') {
            // The browser blocked speech (no user interaction yet).
            done = true;
            clearTimeout(guard);
            this.speaking = false;
            return resolve({ ok: false, reason: 'not-allowed' });
          }
          finish();
        };
        if (onBoundary) u.onboundary = (e) => e.name !== 'sentence' && onBoundary(offset + e.charIndex);
        this.synth.speak(u);
      };
      next();
    });
  }

  /**
   * Speak text that may mix languages (e.g. a Tamil sentence containing the English words "Hey, start",
   * or an answer with English terms). Each part is read with a voice for its own script.
   * Parts with no installed voice are skipped and reported in `missing`.
   * @param prefer languages to choose for scripts shared by several languages (Hindi/Marathi).
   */
  async speakMixed(text, { prefer = [], fallback = 'en-IN', rate, onBoundary } = {}) {
    const runs = scriptRuns(text, prefer, fallback);
    const missing = [];
    for (const run of runs) {
      if (this.hasVoice(run.lang) === false) {
        if (!missing.includes(run.lang)) missing.push(run.lang);
        continue;
      }
      const res = await this.speak(run.text, {
        lang: run.lang,
        rate,
        onBoundary: onBoundary ? (i) => onBoundary(run.offset + i) : undefined,
      });
      if (!res.ok) return { ...res, missing };
    }
    return { ok: missing.length === 0, missing, reason: missing.length ? 'no-voice' : undefined };
  }
}

/** Split long text at sentence boundaries (Chrome cuts off utterances longer than ~15 s). */
export function splitForSpeech(text, max = 220) {
  const out = [];
  const re = /[^.!?।\n]+[.!?।]*\s*|\n+/gu;
  let buf = '';
  let bufStart = 0;
  let m;
  while ((m = re.exec(text))) {
    if (buf && buf.length + m[0].length > max) {
      out.push({ text: buf, offset: bufStart });
      buf = '';
    }
    if (!buf) bufStart = m.index;
    buf += m[0];
  }
  if (buf.trim()) out.push({ text: buf, offset: bufStart });
  return out.filter((c) => c.text.trim());
}
