// Natural voice commands: after the wake word "Hey", the student can say a command in their own words
// ("Hey, start the exam", "Hey, can you read that question again", "Hey, go to question five", "Hey,
// I'm done, submit it"). When the words are not one of the exact built-in commands, this asks a language
// model (Sarvam, server side) which of the app's actions the student meant.
//
// Integrity: the model ONLY chooses an action. It never writes, rewrites or improves answer text. Any words
// it returns (for "replace X with Y", or answer words spoken after "start") are accepted only if they appear
// exactly in what the student said – otherwise they are dropped. The student's answer is never sent to it.

// What the app can do. The model chooses from this list; descriptions are for the model, not phrase patterns.
export const ACTIONS = {
  startDictation: 'start writing / begin answering (also: start or begin the exam, I want to answer)',
  stopDictation: 'stop writing / pause the microphone',
  readQuestion: 'read or repeat the question (the current one), or go to question number N (set "number")',
  nextQuestion: 'go to the next question',
  prevQuestion: 'go to the previous question',
  readAnswer: 'read my whole answer aloud',
  readLastLine: 'read the last line or sentence of my answer',
  deleteLastWord: 'delete the last word',
  deleteLastSentence: 'delete the last sentence or line',
  replace: 'replace a word or phrase in the answer with another (set "old" and "new", copied exactly from the command)',
  newParagraph: 'start a new paragraph',
  fullStop: 'add a full stop',
  undo: 'undo the last change',
  timeLeft: 'how much time is left',
  slower: 'speak more slowly',
  faster: 'speak faster',
  help: 'call the helper / teacher / I need help',
  submit: 'submit / finish the exam',
  confirm: 'yes, confirm (after being asked to confirm submitting)',
  cancel: 'no, cancel, do not submit',
  repeat: "repeat the app's own last message (not the question)",
  listCommands: 'list the commands I can say',
  none: 'not a command for the app',
};

const SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: Object.keys(ACTIONS) },
    // Plain types (no nulls): "" / 0 mean "not used". Nullable fields made the model's output run on.
    number: { type: 'integer' },
    old: { type: 'string' },
    new: { type: 'string' },
    dictation: { type: 'string' },
  },
  required: ['action', 'number', 'old', 'new', 'dictation'],
  additionalProperties: false,
};

function systemPrompt(ctx) {
  const list = Object.entries(ACTIONS)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');
  return `You interpret voice commands in an exam app used by students with disabilities. The student said the wake word "Hey" and then the command below. It may be English, an Indian language, or English words written in an Indian script, and it may contain speech-recognition errors. Choose the ONE action the student most likely wants.

Actions:
${list}

Rules:
- "number": only for readQuestion with a question number (1-${ctx.questionCount || 100}), else 0.
- "old"/"new": only for replace; copy the words exactly as they appear in the command, else "".
- "dictation": only if the command is "start writing" followed by words that are clearly part of an answer (e.g. "start plants make food" -> dictation "plants make food"); copy them exactly. Words that describe the exam or the action ("start the exam", "start writing now") are NOT dictation. Else "".
- Understand the meaning, not exact words, in any language: "I'm done", "finish it", "hand it in" mean submit; "मुझे मदद चाहिए", "உதவி வேண்டும்" mean help; "read that question again" means readQuestion.
- Use "none" only for speech that is clearly not a request to the app, for example an answer sentence such as "the capital of India is Delhi" (never treat answer sentences as startDictation).
Examples:
"start the exam" -> startDictation | "start plants make food" -> startDictation, dictation "plants make food" | "can you read that question again" -> readQuestion | "take me to question 3" -> readQuestion, number 3 | "I'm done, submit it" -> submit | "मुझे मदद चाहिए" -> help | "remove the last word" -> deleteLastWord | "change Delhi to Mumbai" -> replace, old "Delhi", new "Mumbai" | "how long do I have" -> timeLeft | "the capital of India is Delhi" -> none
Context: the student is ${ctx.dictating ? 'currently writing (microphone on for the answer)' : 'not writing right now'}${ctx.confirming ? '; the app has just asked them to confirm submitting the exam' : ''}${ctx.beginning ? '; the exam has not started yet, they are on the start screen' : ''}.
Reply with one line of compact JSON only, e.g. {"action":"nextQuestion","number":0,"old":"","new":"","dictation":""}`;
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Words the model returns are kept only if the student actually said them. */
function spoken(words, command) {
  if (!words) return null;
  const w = norm(words);
  return w && ` ${norm(command)} `.includes(` ${w} `) ? String(words).trim() : null;
}

// Start-page tour (student): what a voice command can do there.
export const TOUR_ACTIONS = {
  next: 'go to the next step of the tour (also: continue, okay, go on, carry on)',
  back: 'go back to the previous step',
  skip: 'skip the tour / go straight to joining the exam',
  repeat: 'read this step again',
  mute: 'stop reading aloud / be quiet',
  none: 'not a request to the tour',
};

function tourPrompt() {
  const list = Object.entries(TOUR_ACTIONS)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');
  return `A student is listening to a short spoken tour of an exam app. They said the wake word "Hey" and then the command below (English, an Indian language, or English words in an Indian script; it may contain speech-recognition errors). Choose the ONE action they most likely want, by meaning, not exact words: "next please", "okay go on" -> next; "go back", "previous one" -> back; "skip this", "take me to the exam" -> skip; "say that again", "pardon" -> repeat; "stop talking" -> mute.

Actions:
${list}

Reply with one line of compact JSON only, e.g. {"action":"next"}`;
}

const TOUR_SCHEMA = {
  type: 'object',
  properties: { action: { type: 'string', enum: Object.keys(TOUR_ACTIONS) } },
  required: ['action'],
  additionalProperties: false,
};

export function createIntentService({ apiKey, model = 'sarvam-105b', fetchImpl = fetch, timeoutMs = 6000 }) {
  const enabled = Boolean(apiKey);

  /** One call to the language model; returns the parsed JSON object (or fields read from a cut-off reply). */
  async function ask(system, command, schema, fields) {
    if (!enabled) {
      const err = new Error('Natural commands are not configured.');
      err.status = 501;
      throw err;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let data;
    try {
      const res = await fetchImpl('https://api.sarvam.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: 100,
          reasoning_effort: null, // a quick decision, no long thinking
          response_format: { type: 'json_schema', json_schema: { name: 'command', schema, strict: true } },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: command },
          ],
        }),
        signal: controller.signal,
      });
      data = await res.json().catch(() => null);
      if (!res.ok) {
        console.warn('[intent] Sarvam chat failed:', res.status, data?.error?.message || '');
        const err = new Error('The command service is not available right now.');
        err.status = 503;
        throw err;
      }
    } catch (e) {
      if (e.status) throw e;
      const err = new Error(e.name === 'AbortError' ? 'The command service took too long.' : 'The command service could not be reached.');
      err.status = e.name === 'AbortError' ? 504 : 503;
      throw err;
    } finally {
      clearTimeout(timer);
    }

    const content = data?.choices?.[0]?.message?.content || '';
    try {
      return JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
    } catch {
      // Cut-off reply: read the fields that are there.
      const field = (k) => content.match(new RegExp(`"${k}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|\\d+)`))?.[1];
      const out = {};
      for (const k of fields) {
        const v = field(k);
        if (v === undefined) continue;
        try {
          out[k] = JSON.parse(v);
        } catch {
          /* skip */
        }
      }
      return out;
    }
  }

  return {
    enabled,

    /** Exam page: "Hey" + any wording → one of the exam ACTIONS. */
    async understand(text, ctx = {}) {
      const command = String(text || '').slice(0, 300).trim();
      if (!command && enabled) return { action: 'none' };
      const out = await ask(systemPrompt(ctx), command, SCHEMA, ['action', 'number', 'old', 'new', 'dictation']);
      const action = Object.hasOwn(ACTIONS, out?.action) ? out.action : 'none';
      const result = { action };
      if (action === 'readQuestion' && Number.isInteger(out.number) && out.number >= 1 && out.number <= (ctx.questionCount || 100)) {
        result.number = out.number;
      }
      if (action === 'replace') {
        result.old = spoken(out.old, command);
        result.new = spoken(out.new, command);
        if (!result.old || !result.new) return { action: 'none' }; // never invent answer words
      }
      if (action === 'startDictation') {
        const d = spoken(out.dictation, command);
        if (d) result.dictation = d;
      }
      return result;
    },

    /**
     * Maths mode safety net: write the student's spoken maths with symbols. The model may ONLY swap spoken
     * operator words for symbols; mathsGuard() (checked by the caller) rejects anything that changes a number,
     * a letter or adds a word.
     */
    async mathsFormat(text) {
      const spokenText = String(text || '').slice(0, 300).trim();
      if (!spokenText) return '';
      const out = await ask(
        'A student with a disability is dictating a maths answer in an exam. Rewrite what they said using maths symbols (+ − × ÷ = / ² ³ √ π ( ) < > ≤ ≥ ≠ %). Only replace spoken operator words with symbols and write number words as digits. Never add, remove, correct or calculate anything: every number, letter and other word must stay exactly as said, in the same order. Reply with one line of compact JSON only, e.g. {"maths":"5 × 3 = 15"}',
        spokenText,
        { type: 'object', properties: { maths: { type: 'string' } }, required: ['maths'], additionalProperties: false },
        ['maths'],
      );
      return typeof out?.maths === 'string' ? out.maths : '';
    },

    /** Start-page tour: "Hey, next please" → next / back / skip / repeat / mute. */
    async understandTour(text) {
      const command = String(text || '').slice(0, 200).trim();
      if (!command && enabled) return { action: 'none' };
      const out = await ask(tourPrompt(), command, TOUR_SCHEMA, ['action']);
      return { action: Object.hasOwn(TOUR_ACTIONS, out?.action) ? out.action : 'none' };
    },
  };
}
