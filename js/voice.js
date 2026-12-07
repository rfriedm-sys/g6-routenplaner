// Natürliche Sprachausgabe über den eigenen Server (Deepgram Aura 2, Englisch).
// Fällt automatisch auf die Browser-Stimme zurück, wenn der Server nicht antwortet.
import { S } from './store.js';
import { serverUrl } from './server.js';

export const VOICES = [['thalia', 'Thalia (weiblich, klar)'], ['luna', 'Luna (weiblich, ruhig)'], ['helena', 'Helena (weiblich, warm)'], ['athena', 'Athena (weiblich, britisch)'],
  ['orion', 'Orion (männlich, ruhig)'], ['arcas', 'Arcas (männlich, natürlich)'], ['apollo', 'Apollo (männlich, freundlich)'], ['draco', 'Draco (männlich, britisch)']];
const cache = new Map();          // Text → Object-URL
let audio = null, lastErr = '';
export const voiceState = { get error() { return lastErr; } };

export const cloudOn = () => (S.voice?.mode || 'cloud') === 'cloud' && S.navLang !== 'de';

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

async function fetchAudio(text, ms = 3000) {
  const key = (S.voice?.speaker || 'thalia') + '|' + text;
  if (cache.has(key)) return cache.get(key);
  const base = await serverUrl(); if (!base) throw new Error('kein Server');
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(base + '/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, speaker: S.voice?.speaker || 'thalia' }), signal: ctl.signal });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
    const url = URL.createObjectURL(await r.blob());
    cache.set(key, url);
    if (cache.size > 80) { const k = cache.keys().next().value; URL.revokeObjectURL(cache.get(k)); cache.delete(k); }
    lastErr = '';
    return url;
  } finally { clearTimeout(to); }
}
/** Ansagen im Voraus holen, damit sie ohne Verzögerung kommen */
export function prefetch(texts) {
  if (!cloudOn()) return;
  texts.filter(Boolean).forEach(t => fetchAudio(t, 8000).catch(e => { lastErr = e.message; }));
}
/** Sprechen: natürliche Stimme, sonst Browser-Stimme */
export async function speakNatural(text, fallback) {
  if (!cloudOn()) return fallback();
  try {
    const url = await fetchAudio(text);
    if (!audio) audio = new Audio();
    window.speechSynthesis?.cancel();
    audio.pause(); audio.src = url; audio.currentTime = 0;
    await audio.play();
  } catch (e) { lastErr = e.message; fallback(); }
}
