const HINDI = `
एक दो तीन चार पाँच छह सात आठ नौ दस
ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस
इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस
इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस
इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास
इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ
इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर
इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी
इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे
`.trim().split(/\s+/);

export const hindiWord = (n) => HINDI[n - 1];

export const VOICES = [
  { id: 'both', label: 'English + Hindi' },
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'Hindi' },
  { id: 'off', label: 'Mute' },
];

const synth = window.speechSynthesis;

const voicesFor = (lang) =>
  (synth?.getVoices() ?? []).filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang));

function speak(text, lang) {
  const u = new SpeechSynthesisUtterance(text);
  const options = voicesFor(lang);
  const voice = options.find((v) => /IN$/i.test(v.lang)) ?? options[0];
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? `${lang}-IN`;
  u.rate = 0.95;
  synth.speak(u);
}

export function callNumber(n, mode) {
  if (!synth || mode === 'off') return;
  synth.cancel();
  if (mode !== 'hi') speak(n < 10 ? `Only number ${n}` : `${[...String(n)].join(' ')}, ${n}`, 'en');
  if (mode !== 'en') speak(hindiWord(n), 'hi');
}

// Phones only allow speech after a tap, so the first tap plays a silent word.
export function unlockVoice() {
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}

// The voice list loads late on some phones. An empty list means "unknown", not "missing".
export const hindiVoiceMissing = () => Boolean(synth?.getVoices().length) && !voicesFor('hi').length;
