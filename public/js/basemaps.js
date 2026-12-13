// Built-in outline maps (World, India) a student can open by voice on any question that has no picture
// of its own: "Hey, world map", "Hey, open India map", "Hey, close map", "Hey, map help".
// The chosen map is stored as one line in the answer ("🗺 India map"), so saving, undo, the answer sheet
// and encryption work as for every other answer. A spoken guide explains the map in the student's
// language; the commands themselves stay in English.
// Pure functions, no DOM: unit-tested in Node.
import { normalizePhrase } from './grid.js';

export const BASE_MAPS = {
  world: { name: 'World map', url: '/maps/world.svg' },
  india: { name: 'India map', url: '/maps/india.svg' },
};

const MAP_LINE = /^🗺 (World|India) map\s*$/mu;
const MAP_LINES = /^🗺 (?:World|India) map\s*$\n?/gmu;

/** 'world' | 'india' | null – the built-in map chosen in an answer. */
export function baseMapOf(text) {
  const m = MAP_LINE.exec(String(text || ''));
  return m ? m[1].toLowerCase() : null;
}

/** The answer with the map line set to `key` (or removed when key is null). The map line comes first. */
export function setBaseMap(text, key) {
  const rest = String(text || '').replace(MAP_LINES, '').replace(/^\n+/, '');
  if (!key) return rest;
  const line = `🗺 ${BASE_MAPS[key].name}`;
  return rest ? `${line}\n${rest}` : line;
}

/** The answer without the map line (for reading aloud). */
export const withoutBaseMap = (text) => setBaseMap(text, null);

/**
 * A map command, or null.
 * @returns {{ action: 'open', map: 'world'|'india' } | { action: 'close' } | { action: 'help' } | null}
 */
export function mapCommand(phrase) {
  const p = normalizePhrase(phrase);
  let m;
  if ((m = /^(?:please )?(?:open|show|use|give me|start|bring|get|load|switch to|change to)? ?(?:me )?(?:the |a |an )?(world|india|indian|india's) map(?: please)?$/.exec(p))) {
    return { action: 'open', map: m[1] === 'world' ? 'world' : 'india' };
  }
  if ((m = /^(?:please )?(?:open|show|use|give me|start|load)? ?(?:the |a )?map of (?:the )?(world|india)(?: please)?$/.exec(p))) {
    return { action: 'open', map: m[1] };
  }
  if (/^(?:please )?(?:close|hide|remove|exit|clear|delete) (?:the )?(?:world |india |indian )?map(?: please)?$/.test(p)) return { action: 'close' };
  if (/^(?:map help|help (?:with |for |on )?(?:the )?map|how (?:do i |to )use (?:the )?map|map commands|map tour|explain (?:the )?map)$/.test(p)) return { action: 'help' };
  return null;
}

// ---------------------------------------------------------------- the spoken guide

const MAP_NAMES = {
  en: { world: 'the World map', india: 'the India map' },
  ta: { world: 'உலக வரைபடம்', india: 'இந்திய வரைபடம்' },
  hi: { world: 'विश्व का नक्शा', india: 'भारत का नक्शा' },
  bn: { world: 'বিশ্বের মানচিত্র', india: 'ভারতের মানচিত্র' },
  te: { world: 'ప్రపంచ పటం', india: 'భారతదేశ పటం' },
  mr: { world: 'जगाचा नकाशा', india: 'भारताचा नकाशा' },
};

const GUIDE = {
  en: [
    '{map} is open. It has a grid: letters A to H go across, numbers 1 to 8 go down. Every square has a name, like D7.',
    'To mark a place, say: Hey, mark Chennai at D7. Or say: Hey, point at D7. Then say: Hey, name it Chennai.',
    'Every square has nine spots. For example: Hey, mark Delhi at top right of C3.',
    'To nudge the last mark, say: Hey, little right, or Hey, little up. For a bigger step: Hey, more left.',
    'Hey, move Chennai to E7 moves a mark. Hey, remove Chennai takes it off. Hey, read my marks reads them all.',
    'Say Hey, map help to hear this again, or Hey, close map to close it.',
  ],
  ta: [
    '{map} திறக்கப்பட்டது. இதில் ஒரு கட்டம் உள்ளது: மேலே A முதல் H வரை எழுத்துகள், பக்கத்தில் 1 முதல் 8 வரை எண்கள். ஒவ்வொரு சதுரத்துக்கும் D7 போல ஒரு பெயர் உண்டு.',
    'ஒரு இடத்தைக் குறிக்க சொல்லுங்கள்: Hey, mark Chennai at D7. அல்லது Hey, point at D7 என்று சொல்லுங்கள். பிறகு Hey, name it Chennai என்று சொல்லுங்கள்.',
    'ஒவ்வொரு சதுரத்திலும் ஒன்பது இடங்கள் உள்ளன. உதாரணம்: Hey, mark Delhi at top right of C3.',
    'கடைசிக் குறியைச் சிறிது நகர்த்த: Hey, little right, அல்லது Hey, little up. அதிகம் நகர்த்த: Hey, more left.',
    'Hey, move Chennai to E7 என்றால் குறி நகரும். Hey, remove Chennai என்றால் குறி நீக்கப்படும். Hey, read my marks என்றால் எல்லாக் குறிகளும் படிக்கப்படும்.',
    'மீண்டும் கேட்க Hey, map help. வரைபடத்தை மூட Hey, close map.',
  ],
  hi: [
    '{map} खुल गया है। इस पर एक ग्रिड है: ऊपर A से H तक अक्षर, और किनारे पर 1 से 8 तक अंक। हर खाने का एक नाम है, जैसे D7।',
    'कोई जगह चिह्नित करने के लिए बोलिए: Hey, mark Chennai at D7. या बोलिए Hey, point at D7. फिर बोलिए Hey, name it Chennai.',
    'हर खाने में नौ जगहें हैं। जैसे: Hey, mark Delhi at top right of C3.',
    'आख़िरी निशान को थोड़ा खिसकाने के लिए: Hey, little right, या Hey, little up. ज़्यादा खिसकाने के लिए: Hey, more left.',
    'Hey, move Chennai to E7 से निशान नई जगह जाएगा। Hey, remove Chennai से निशान मिट जाएगा। Hey, read my marks से सारे निशान पढ़े जाएँगे।',
    'दोबारा सुनने के लिए Hey, map help. नक्शा बंद करने के लिए Hey, close map.',
  ],
  bn: [
    '{map} খোলা হয়েছে। এতে একটি গ্রিড আছে: ওপরে A থেকে H অক্ষর, পাশে 1 থেকে 8 সংখ্যা। প্রতিটি ঘরের একটি নাম আছে, যেমন D7।',
    'কোনো জায়গা চিহ্নিত করতে বলুন: Hey, mark Chennai at D7. অথবা বলুন Hey, point at D7. তারপর বলুন Hey, name it Chennai.',
    'প্রতিটি ঘরে নয়টি জায়গা আছে। যেমন: Hey, mark Delhi at top right of C3.',
    'শেষ চিহ্নটি একটু সরাতে: Hey, little right, অথবা Hey, little up. বেশি সরাতে: Hey, more left.',
    'Hey, move Chennai to E7 বললে চিহ্ন সরে যাবে। Hey, remove Chennai বললে চিহ্ন মুছে যাবে। Hey, read my marks বললে সব চিহ্ন পড়ে শোনানো হবে।',
    'আবার শুনতে Hey, map help. মানচিত্র বন্ধ করতে Hey, close map.',
  ],
  te: [
    '{map} తెరవబడింది. దీనిపై ఒక గ్రిడ్ ఉంది: పైన A నుండి H వరకు అక్షరాలు, పక్కన 1 నుండి 8 వరకు అంకెలు. ప్రతి గడికి D7 లాంటి ఒక పేరు ఉంది.',
    'ఒక ప్రదేశాన్ని గుర్తించడానికి చెప్పండి: Hey, mark Chennai at D7. లేదా Hey, point at D7 అని చెప్పండి. తర్వాత Hey, name it Chennai అని చెప్పండి.',
    'ప్రతి గడిలో తొమ్మిది స్థానాలు ఉన్నాయి. ఉదాహరణ: Hey, mark Delhi at top right of C3.',
    'చివరి గుర్తును కొంచెం జరపడానికి: Hey, little right, లేదా Hey, little up. ఎక్కువ జరపడానికి: Hey, more left.',
    'Hey, move Chennai to E7 అంటే గుర్తు కదులుతుంది. Hey, remove Chennai అంటే గుర్తు తొలగిపోతుంది. Hey, read my marks అంటే అన్ని గుర్తులు చదివి వినిపిస్తాయి.',
    'మళ్ళీ వినడానికి Hey, map help. పటం మూసివేయడానికి Hey, close map.',
  ],
  mr: [
    '{map} उघडला आहे. त्यावर एक ग्रिड आहे: वर A ते H अक्षरे, बाजूला 1 ते 8 अंक. प्रत्येक चौकोनाला D7 सारखे नाव आहे.',
    'एखादे ठिकाण दाखवण्यासाठी म्हणा: Hey, mark Chennai at D7. किंवा म्हणा Hey, point at D7. मग म्हणा Hey, name it Chennai.',
    'प्रत्येक चौकोनात नऊ जागा आहेत. उदाहरण: Hey, mark Delhi at top right of C3.',
    'शेवटची खूण थोडी सरकवण्यासाठी: Hey, little right, किंवा Hey, little up. जास्त सरकवण्यासाठी: Hey, more left.',
    'Hey, move Chennai to E7 म्हटल्यास खूण सरकेल. Hey, remove Chennai म्हटल्यास खूण पुसली जाईल. Hey, read my marks म्हटल्यास सर्व खुणा वाचल्या जातील.',
    'पुन्हा ऐकण्यासाठी Hey, map help. नकाशा बंद करण्यासाठी Hey, close map.',
  ],
};

const SHORT = {
  en: {
    closed: 'Map closed. Say Hey, undo to bring it back with your marks.',
    noMap: 'No map is open. Say Hey, world map, or Hey, India map.',
    hasPicture: 'This question already has its own picture. Mark the places on it.',
  },
  ta: {
    closed: 'வரைபடம் மூடப்பட்டது. குறிகளுடன் திரும்பப் பெற Hey, undo என்று சொல்லுங்கள்.',
    noMap: 'எந்த வரைபடமும் திறக்கப்படவில்லை. Hey, world map அல்லது Hey, India map என்று சொல்லுங்கள்.',
    hasPicture: 'இந்தக் கேள்விக்கு ஏற்கனவே ஒரு படம் உள்ளது. அதிலேயே இடங்களைக் குறியுங்கள்.',
  },
  hi: {
    closed: 'नक्शा बंद हो गया। निशानों के साथ वापस लाने के लिए Hey, undo बोलिए।',
    noMap: 'कोई नक्शा खुला नहीं है। Hey, world map या Hey, India map बोलिए।',
    hasPicture: 'इस प्रश्न के साथ पहले से एक चित्र है। उसी पर जगहें चिह्नित कीजिए।',
  },
  bn: {
    closed: 'মানচিত্র বন্ধ হয়েছে। চিহ্নসহ ফিরিয়ে আনতে বলুন Hey, undo.',
    noMap: 'কোনো মানচিত্র খোলা নেই। বলুন Hey, world map অথবা Hey, India map.',
    hasPicture: 'এই প্রশ্নের সঙ্গে আগে থেকেই একটি ছবি আছে। সেখানেই জায়গাগুলো চিহ্নিত করুন।',
  },
  te: {
    closed: 'పటం మూసివేయబడింది. గుర్తులతో తిరిగి తెరవడానికి Hey, undo అని చెప్పండి.',
    noMap: 'ఏ పటమూ తెరవలేదు. Hey, world map లేదా Hey, India map అని చెప్పండి.',
    hasPicture: 'ఈ ప్రశ్నకు ఇప్పటికే ఒక చిత్రం ఉంది. దానిపైనే ప్రదేశాలను గుర్తించండి.',
  },
  mr: {
    closed: 'नकाशा बंद झाला. खुणांसह परत आणण्यासाठी Hey, undo म्हणा.',
    noMap: 'कोणताही नकाशा उघडलेला नाही. Hey, world map किंवा Hey, India map म्हणा.',
    hasPicture: 'या प्रश्नासोबत आधीच एक चित्र आहे. त्यावरच ठिकाणे दाखवा.',
  },
};

/** Language codes the guide is written in. */
export const GUIDE_LANGS = Object.keys(GUIDE);

const codeOf = (lang) => {
  const c = String(lang || 'en').slice(0, 2).toLowerCase();
  return GUIDE[c] ? c : 'en';
};

/** The guide as sentences, in `lang` ('ta-IN', 'hi' …; English if the language has no guide). */
export function mapGuide(lang, key = 'india') {
  const c = codeOf(lang);
  const name = MAP_NAMES[c][key] || MAP_NAMES[c].india;
  return GUIDE[c].map((s, i) => (i === 0 ? s.replace('{map}', c === 'en' ? name[0].toUpperCase() + name.slice(1) : name) : s));
}

/** A short message ('closed' | 'noMap' | 'hasPicture') in `lang`. */
export const mapMessage = (lang, key) => SHORT[codeOf(lang)][key];
