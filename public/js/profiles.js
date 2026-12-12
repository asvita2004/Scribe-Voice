// Disability profiles. One voice engine serves every profile; a profile is only a preset of features.
// Shared by the browser and the server (server validates profile ids with this file).
//
// To add a profile in phase 2: set `available: true` and give it a `features` object.
// The exam screen reads only the merged `features`, so no other code needs to change
// unless the profile introduces a brand-new feature flag.

export const FEATURE_DEFAULTS = Object.freeze({
  autoReadQuestion: false, // read each question aloud as soon as it is shown
  bigSpeakButton: false,   // the speak button fills most of the screen
  touchEditing: false,     // answer box can be edited by keyboard / touch
  wordHighlight: false,    // highlight each word while a question is read
  dyslexiaFont: false,     // spaced, dyslexia-friendly typography
  largeText: false,
  largeButtons: false,
  highContrast: false,
  handsFree: false,        // keep listening for the wake word, no tapping needed
  autoScroll: false,       // keep the latest dictated text in view
  spokenFeedback: true,    // speak confirmations after commands (always on for every profile; not read by the exam page yet)
  spokenTimer: true,       // speak the 10 / 5 / 1 minute warnings
  simpleMode: false,       // a few big picture buttons, extra controls hidden, simple instructions
  slowSpeech: false,       // read aloud more slowly
  captions: false,         // everything the app says is also shown as large captions
  visualAlerts: false,     // beeps and warnings also flash the screen and vibrate
  typingFirst: false,      // answers are typed, not spoken (chosen for students whose speech is hard to recognise)
});

export const PROFILES = Object.freeze({
  visual: {
    id: 'visual',
    phase: 1,
    available: true,
    label: 'Visual impairment',
    short: 'Blind / low vision',
    description: 'Questions read aloud automatically, full voice editing, spoken timer, one big speak button, large high-contrast text.',
    // High contrast + large text serve low-vision students and cost blind students nothing.
    features: { autoReadQuestion: true, bigSpeakButton: true, largeText: true, largeButtons: true, highContrast: true, autoScroll: true },
  },
  dyslexia: {
    id: 'dyslexia',
    phase: 1,
    available: true,
    label: 'Dyslexia / learning disability',
    short: 'Reads and spells slowly',
    description: 'Large spaced text, question read on tap with word highlighting, edit by voice or touch.',
    features: { touchEditing: true, wordHighlight: true, dyslexiaFont: true, largeText: true },
  },
  motor: {
    id: 'motor',
    phase: 1,
    available: true,
    label: 'Motor disability',
    short: 'Hand injury / missing limb',
    description: 'Hands-free with the wake word "Hey", auto-scroll, full voice editing, large buttons.',
    features: { handsFree: true, autoScroll: true, largeButtons: true },
  },
  intellectual: {
    id: 'intellectual',
    phase: 2,
    available: true,
    label: 'Intellectual disability (Simple mode)',
    short: 'Learns best with fewer steps',
    description: 'One question at a time in very large text, four big picture buttons (Next, Hear again, Help, Finish), slower reading and a few simple commands.',
    features: { simpleMode: true, autoReadQuestion: true, bigSpeakButton: true, largeText: true, largeButtons: true, slowSpeech: true },
  },
  hearing: {
    id: 'hearing',
    phase: 2,
    available: true,
    label: 'Hearing impairment',
    short: 'Deaf or hard of hearing',
    description: 'Everything the app says is shown as large captions; beeps and time warnings flash the screen and vibrate. Answer by voice or by typing.',
    features: { captions: true, visualAlerts: true, touchEditing: true },
  },
});

export const AVAILABLE_PROFILE_IDS = Object.values(PROFILES)
  .filter((p) => p.available)
  .map((p) => p.id);

/** Options a helper may set per student on top of the profile presets. */
export const OPTION_KEYS = ['highContrast', 'largeText', 'largeButtons', 'handsFree', 'typingFirst'];

/**
 * Merge one or more profiles (a student may have more than one condition) plus helper options.
 * A feature is on if any selected profile turns it on; explicit helper options override.
 */
export function resolveProfile(ids = [], options = {}) {
  const features = { ...FEATURE_DEFAULTS };
  const valid = ids.filter((id) => PROFILES[id]?.available);
  for (const id of valid) {
    for (const [k, v] of Object.entries(PROFILES[id].features)) if (v === true) features[k] = true;
  }
  for (const k of OPTION_KEYS) {
    if (typeof options[k] === 'boolean') features[k] = options[k];
  }
  return { ids: valid, labels: valid.map((id) => PROFILES[id].label), features };
}
