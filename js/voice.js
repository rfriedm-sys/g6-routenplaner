// Natürliche Sprachausgabe über den eigenen Server (Deepgram Aura 2, Englisch).
// Fällt automatisch auf die Browser-Stimme zurück, wenn der Server nicht antwortet.
import { S } from './store.js';
import { serverUrl, serverFetch, hasAccess } from './server.js';

export const VOICES = [['thalia', 'Thalia (weiblich, klar)'], ['luna', 'Luna (weiblich, ruhig)'], ['helena', 'Helena (weiblich, warm)'], ['athena', 'Athena (weiblich, britisch)'],
  ['orion', 'Orion (männlich, ruhig)'], ['arcas', 'Arcas (männlich, natürlich)'], ['apollo', 'Apollo (männlich, freundlich)'], ['draco', 'Draco (männlich, britisch)']];
const cache = new Map();          // Text → Object-URL
let audio = null, lastErr = '';
export const voiceState = { get error() { return lastErr; } };

export const cloudOn = () => (S.voice?.mode || 'cloud') === 'cloud' && S.navLang !== 'de' && hasAccess();

// Ein Audio-Element, das beim ersten Tippen freigeschaltet wird (Browser verbieten Ton ohne Berührung)
function silentWav() {
  const n = 800, b = new ArrayBuffer(44 + n), v = new DataView(b), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
export function unlockAudio() {
  if (audio) return;
  audio = new Audio(); audio.src = silentWav(); audio.play().catch(() => {});
}
addEventListener('pointerdown', unlockAudio, { once: true, capture: true });

// Laufende und fertige Abrufe teilen sich einen Eintrag (kein doppelter Abruf, wenn die Ansage noch lädt)
function fetchAudio(text) {
  const key = (S.voice?.speaker || 'thalia') + '|' + text;
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const base = await serverUrl(); if (!base) throw new Error('kein Server');
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await serverFetch('/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, speaker: S.voice?.speaker || 'thalia' }), signal: ctl.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
      lastErr = '';
      return URL.createObjectURL(await r.blob());
    } finally { clearTimeout(to); }
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  if (cache.size > 80) { const k = cache.keys().next().value; cache.get(k).then(u => URL.revokeObjectURL(u)).catch(() => {}); cache.delete(k); }
  return p;
}
/** Ansagen im Voraus holen, damit sie ohne Verzögerung kommen */
export function prefetch(texts) {
  if (!cloudOn()) return;
  texts.filter(Boolean).forEach(t => fetchAudio(t).catch(e => { lastErr = e.message; }));
}
/** Sprechen: natürliche Stimme, sonst Browser-Stimme */
// maxWait: so lange höchstens auf die natürliche Stimme warten – danach lieber sofort die Browser-Stimme (Abbiegen darf nicht zu spät kommen)
let seq = 0;
/** Laufende Ansage sofort stoppen (natürliche und Browser-Stimme) – nie zwei Stimmen übereinander */
export function stopSpeech() {
  try { audio?.pause(); } catch {}
  try { window.speechSynthesis?.cancel(); } catch {}
}
export async function speakNatural(text, fallback, maxWait = 8000) {
  const my = ++seq;                       // jede neue Ansage ersetzt die vorige, auch wenn deren Ton noch lädt
  if (!cloudOn()) { stopSpeech(); return fallback(); }
  try {
    const url = await Promise.race([fetchAudio(text), new Promise((_, rej) => setTimeout(() => rej(new Error('zu langsam')), maxWait))]);
    if (my !== seq) return;               // inzwischen kam eine neuere Ansage
    if (!audio) audio = new Audio();
    stopSpeech();
    audio.src = url; audio.currentTime = 0;
    await audio.play();
    lastErr = '';
  } catch (e) {
    lastErr = e.message;
    if (my !== seq) return;
    stopSpeech(); fallback();
  }
}

// Beste Browser-Stimme für die Sprache: natürliche/Premium-Stimmen zuerst, die Spaß-Stimmen von macOS
// (Eddy, Grandma, Zarvox …) nie – sonst klingt die Ansage blechern
const FUN = /eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph/i;
const GOOD = { de: /anna|petra|markus|yannick|helena|viktor|katja|conrad|amala|google deutsch/i, en: /daniel|kate|serena|oliver|arthur|martha|google uk|sonia|libby|ryan|hazel/i };
export function bestVoice(lang) {
  const all = window.speechSynthesis?.getVoices() || [];
  const l2 = lang.slice(0, 2), full = lang.replace('_', '-');
  const cand = all.filter(v => (v.lang || '').replace('_', '-').toLowerCase().startsWith(l2) && !FUN.test(v.name));
  const score = v => (/premium|enhanced|natural|neural|online/i.test(v.name) ? 8 : 0) + (GOOD[l2]?.test(v.name) ? 4 : 0) + ((v.lang || '').replace('_', '-') === full ? 2 : 0) + (v.localService ? 0 : 1);
  return cand.sort((a, b) => score(b) - score(a))[0] || null;
}
