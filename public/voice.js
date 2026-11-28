// Thin wrappers around the browser Web Speech API: SpeechRecognition (input) and speechSynthesis (output).

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = !!Recognition;
export const canSpeak = 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

const ERRORS = {
  'not-allowed': 'Mic permission chahiye. Browser mein microphone allow kariye.',
  'service-not-allowed': 'Mic permission chahiye. Browser mein microphone allow kariye.',
  'no-speech': 'Kuch suna nahi, phir se boliye.',
  'audio-capture': 'Mic nahi mila. Microphone check kariye.',
  network: 'Voice ke liye internet chahiye. Aap neeche likh bhi sakte hain.',
  aborted: '',
};

let rec = null;
let listening = false;
let restartQueued = false;
let handlers = {};

/** Create the recogniser once. handlers: onStart, onInterim(text), onFinal(alternatives[]), onError(msg), onEnd. */
export function initRecognition(h) {
  handlers = h;
  if (!canListen || rec) return;
  rec = new Recognition();
  rec.lang = 'hi-IN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 3;

  rec.onstart = () => {
    listening = true;
    handlers.onStart?.();
  };
  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) {
        const alternatives = Array.from(result)
          .map((alt) => alt.transcript.trim())
          .filter(Boolean);
        if (alternatives.length) handlers.onFinal?.(alternatives);
      } else {
        interim += result[0].transcript;
      }
    }
    if (interim) handlers.onInterim?.(interim.trim());
  };
  rec.onerror = (event) => {
    const msg = ERRORS[event.error] ?? `Voice error: ${event.error}. Aap neeche likh sakte hain.`;
    if (msg) handlers.onError?.(msg, event.error);
  };
  rec.onend = () => {
    listening = false;
    handlers.onEnd?.();
    if (restartQueued) {
      restartQueued = false;
      startListening();
    }
  };
}

export function setRecognitionLang(lang) {
  if (rec) rec.lang = lang === 'en' ? 'en-IN' : 'hi-IN';
}

export const isListening = () => listening;

export function startListening() {
  if (!rec) return;
  if (listening) {
    // The previous session is still closing (common right after a quick reply): start once it ends.
    restartQueued = true;
    return;
  }
  cancelSpeech(); // never record our own voice reply
  try {
    rec.start();
  } catch {
    // start() throws if a previous session has not fully ended yet; try once more shortly.
    setTimeout(() => {
      try { rec.start(); } catch { handlers.onEnd?.(); }
    }, 250);
  }
}

export function stopListening() {
  restartQueued = false;
  if (rec && listening) rec.stop();
}

// ---- speech output -----------------------------------------------------------

let voices = [];
function loadVoices() {
  if (canSpeak) voices = window.speechSynthesis.getVoices();
}
if (canSpeak) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

function pickVoice(lang) {
  if (!voices.length) loadVoices();
  const by = (test) => voices.find((v) => test(v.lang.toLowerCase().replace('_', '-')));
  if (lang === 'hi') return by((l) => l.startsWith('hi'));
  return by((l) => l === 'en-in') || by((l) => l.startsWith('en'));
}

export function cancelSpeech() {
  if (canSpeak) window.speechSynthesis.cancel();
}

/**
 * Speak a reply. Calls onEnd exactly once when done (or straight away when muted/unsupported).
 * Chrome sometimes never fires "end", so a length-based timer is the safety net.
 */
export function speak(text, lang, { muted = false, onEnd } = {}) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    onEnd?.();
  };
  if (muted || !canSpeak || !text) {
    setTimeout(finish, 0);
    return;
  }
  cancelSpeech();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const voice = pickVoice(lang);
  if (voice) u.voice = voice;
  u.rate = 1.0;
  u.onend = finish;
  u.onerror = finish;
  window.speechSynthesis.speak(u);
  setTimeout(finish, 1500 + text.length * 90);
}
