// Automatischer Abgleich der Einstellungen zwischen deinen Geräten (Mac, iPhone, Auto).
// Ende-zu-Ende verschlüsselt: Der Server sieht nur einen Zufallsnamen und unlesbare Daten.
import { S, save, sanitizeState, onChange } from './store.js';
import { serverUrl, serverFetch, hasAccess } from './server.js';

export const SYNC_KEYS = ['tomtomKey', 'ocmKey', 'providers', 'customProviders', 'stationPrices', 'favorites', 'recent', 'plan', 'vehicle', 'warn',
  'ampAuto', 'currency', 'homePrice', 'homeCur', 'uiLang', 'navLang', 'voice', 'navMap', 'navView', 'useFactor', 'lossPct', 'vignettes'];
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const sha = s => crypto.subtle.digest('SHA-256', enc.encode(s));

let keyCache = null, applying = false, lastSent = '', timer = null;
export const syncState = { status: '', at: 0 };

async function keys() {
  if (keyCache?.id === S.sync.id) return keyCache;
  const name = hex(await sha('g6-store:' + S.sync.id));
  const k = await crypto.subtle.importKey('raw', await sha('g6-enc:' + S.sync.id), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return keyCache = { id: S.sync.id, name, k };
}
const snapshot = () => { const d = {}; for (const k of SYNC_KEYS) if (S[k] !== undefined) d[k] = S[k]; return JSON.stringify(d); };

export function newSyncId() { const a = new Uint8Array(32); crypto.getRandomValues(a); return hex(a); }

export async function push(force = false) {
  if (!S.sync?.on || !S.sync.id) return;
  const base = await serverUrl(); if (!base) { syncState.status = 'Server noch nicht eingerichtet'; return; }
  const snap = snapshot();
  if (!force && snap === lastSent) return;
  const { name, k } = await keys();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(snap));
  const t = Date.now();
  if (!hasAccess()) { syncState.status = 'kein Zugangscode'; return; }
  const r = await serverFetch(`/sync/${name}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t, iv: b64(iv), ct: b64(ct) }) });
  if (!r.ok) { syncState.status = 'Speichern fehlgeschlagen (' + r.status + ')'; return; }
  lastSent = snap; S.sync.t = t; applying = true; save(); applying = false;
  syncState.status = 'abgeglichen'; syncState.at = t;
}

export async function pull() {
  if (!S.sync?.on || !S.sync.id) return false;
  const base = await serverUrl(); if (!base) { syncState.status = 'Server noch nicht eingerichtet'; return false; }
  const { name, k } = await keys();
  if (!hasAccess()) { syncState.status = 'kein Zugangscode'; return false; }
  const r = await serverFetch(`/sync/${name}`, { cache: 'no-store' });
  if (r.status === 404) { await push(true); return false; }
  if (!r.ok) { syncState.status = 'Laden fehlgeschlagen (' + r.status + ')'; return false; }
  const j = await r.json();
  syncState.at = Date.now(); syncState.status = 'abgeglichen';
  if (!j || !(j.t > (S.sync.t || 0))) { if (snapshot() !== lastSent && lastSent) await push(); return false; }
  const data = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, k, unb64(j.ct))));
  applying = true;
  for (const key of SYNC_KEYS) if (data[key] !== undefined) S[key] = data[key];
  sanitizeState(S);
  S.sync.t = j.t; save(); applying = false;
  lastSent = snapshot();
  return true;
}

/** Start: holen, danach bei jeder Änderung (gebündelt) senden und regelmäßig nachsehen */
export function startSync(onRemoteChange) {
  const run = async () => { try { if (await pull()) onRemoteChange?.(); } catch (e) { syncState.status = 'Fehler: ' + e.message; } };
  run().then(() => { lastSent = lastSent || snapshot(); });
  onChange(() => {
    if (applying || !S.sync?.on) return;
    clearTimeout(timer); timer = setTimeout(() => push().catch(e => { syncState.status = 'Fehler: ' + e.message; }), 4000);
  });
  setInterval(run, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); });
}
