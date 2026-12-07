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
export async function speakNatural(text, fallback, maxWait = 8000) {
  if (!cloudOn()) return fallback();
  try {
    const url = await Promise.race([fetchAudio(text), new Promise((_, rej) => setTimeout(() => rej(new Error('zu langsam')), maxWait))]);
    if (!audio) audio = new Audio();
    window.speechSynthesis?.cancel();
    audio.pause(); audio.src = url; audio.currentTime = 0;
    await audio.play();
    lastErr = '';
  } catch (e) { lastErr = e.message; fallback(); }
}
