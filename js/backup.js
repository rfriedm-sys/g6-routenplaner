// Abgleich und Sicherung: alle Geräte mit demselben Zugangscode sind ein Klon.
// Der gemeinsame Stand liegt verschlüsselt auf dem eigenen Server (Schlüssel aus dem Zugangscode – der Server kann nichts lesen).
// Pro Einstellung gilt die neueste Änderung, egal auf welchem Gerät. Fahrten, Ladebuch und Stationspreise werden vereinigt.
// Keine Rückfragen, keine Konflikte. Wird der Browser-Speicher gelöscht, holt der Zugangscode (persönlicher Link) alles zurück.
import { mergeEntries, mergeDeleted, normalize } from './logbook.js';
import { S, save, sanitizeState, onChange } from './store.js';
import { serverFetch, hasAccess } from './server.js';

const SKIP = new Set(['access', 'fx', 'serverUrl', 'backupT', 'sync', 'obd']);   // obd: Adapter gehört zum Gerät (Auto), nicht abgleichen   // Code, Tageskurs, Serveradresse, Merker, alter Abgleich
const DEBOUNCE = 8000, POLL = 2 * 60000;
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => { let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const sha = s => crypto.subtle.digest('SHA-256', enc.encode(s));

export const backupState = { status: '', at: 0 };
let cache = null, timer = null, applying = false, busy = null;
const hooks = {};

// ---- Zeitstempel pro Einstellung (lokal) ----
// keyT: wann jede Einstellung hier zuletzt geändert wurde; keyH: Prüfsumme ihres Werts, um Änderungen zu erkennen
const LS = { t: 'g6rp.keyT', h: 'g6rp.keyH' };
const load = k => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + '.' + s.length; };
const keys = () => Object.keys(S).filter(k => !SKIP.has(k) && S[k] !== undefined);
/** Welche Einstellungen haben sich seit dem letzten Blick geändert? → Zeitstempel setzen. */
function markChanges(now = Date.now()) {
  const kt = load(LS.t), kh = load(LS.h), init = !!kh.__init;
  // erster Lauf nach dem Update: Startwert = letzte Änderung auf diesem Gerät (aus der früheren Sicherung)
  let first = 0; if (!init) { try { first = +localStorage.getItem('g6rp.changedAt') || S.backupT || 0; } catch {} }
  for (const k of keys()) {
    const h = hash(JSON.stringify(S[k]));
    if (kh[k] !== h) { kh[k] = h; kt[k] = init ? now : (kt[k] || first); }
  }
  kh.__init = 1; store(LS.t, kt); store(LS.h, kh);
}

async function slot() {
  const code = S.access?.code; if (!code) return null;
  if (cache?.code === code) return cache;
  // Ab v0.18.2 eigener Speicherplatz: ältere App-Fassungen (noch offene Tabs, Auto nicht neu geladen) schreiben in den
  // alten Platz und können den neuen Stand nicht mehr überschreiben. Der alte Platz wird nur einmal zum Umzug gelesen.
  const name = hex(await sha('g6-backup2:' + code)), old = hex(await sha('g6-backup:' + code));
  const k = await crypto.subtle.importKey('raw', await sha('g6-bkenc:' + code), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return cache = { code, name, old, k };
}
async function fetchRemote() {
  const sl = await slot();
  let r = await serverFetch(`/sync/${sl.name}`, { cache: 'no-store' });
  if (r.status === 404) r = await serverFetch(`/sync/${sl.old}`, { cache: 'no-store' });   // Umzug vom alten Platz
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Sicherung laden fehlgeschlagen (' + r.status + ')');
  const j = await r.json();
  const data = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, sl.k, unb64(j.ct))));
  const kt = data._kt || {}; delete data._kt;
  return { t: j.t, data, kt };
}
async function push(data, kt) {
  const sl = await slot(); if (!sl) return 0;
  let payload = { ...data, _kt: kt }, s = JSON.stringify(payload);
  // Obergrenze des Servers (300 kB): notfalls die ältesten Fahrten weglassen – Einstellungen gehen immer mit
  while (s.length > 270000 && payload.trips?.length > 20) { payload = { ...payload, trips: payload.trips.slice(Math.ceil(payload.trips.length / 4)) }; s = JSON.stringify(payload); }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sl.k, enc.encode(s));
  const t = Date.now(), body = JSON.stringify({ t, v: 2, iv: b64(iv), ct: b64(ct) });
  const r = await serverFetch(`/sync/${sl.name}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  if (!r.ok) throw new Error('Sichern fehlgeschlagen (' + r.status + ')');
  return t;
}

// Fahrten, Ladebuch: Vereinigung (nichts geht verloren; bei gleichem Eintrag gilt die neuere Seite)

/** Einmal abgleichen. Gibt die Liste der Einstellungen zurück, die sich hier geändert haben. */
export function syncNow() { if (!busy) busy = doSync().finally(() => { busy = null; }); return busy; }
async function doSync() {
  if (!hasAccess()) return [];
  markChanges();
  const kt = load(LS.t);
  const remote = await fetchRemote();
  if (normalize(S)) save();
  if (remote) normalize(remote.data);   // alte Fassung vom Server: ids nachrüsten
  const local = {}; for (const k of keys()) local[k] = S[k];
  const mkt = { ...kt }, changedHere = [], merged = {};
  let needPush = !remote;
  if (remote) {
    // Fahrten/Ladebuch/Löschmerker zuerst gemeinsam zusammenführen und bereinigen (doppelte Ladungen usw.)
    const del = mergeDeleted(local.deleted, remote.data.deleted);
    const logs = { deleted: del, trips: mergeEntries(local.trips, remote.data.trips, del), charges: mergeEntries(local.charges, remote.data.charges, del) };
    normalize(logs);
    for (const k of new Set([...Object.keys(remote.data), ...Object.keys(local)])) {
      if (SKIP.has(k) || k === '__proto__' || !Object.hasOwn(S, k)) continue;   // nur bekannte Felder
      const rv = remote.data[k], lv = local[k];
      const rT = remote.kt[k] ?? (rv !== undefined ? remote.t : 0), lT = kt[k] ?? 0;
      let v;
      if (k in logs) v = logs[k];
      else if (k === 'diag') v = { ...(rv || {}), ...(lv || {}), ...Object.fromEntries(Object.entries(rv || {}).filter(([id, x]) => !lv?.[id] || (x?.at || 0) > (lv[id]?.at || 0))) };
      else if (k === 'stationPrices') v = rT > lT ? { ...(lv || {}), ...(rv || {}) } : { ...(rv || {}), ...(lv || {}) };
      else v = rv === undefined ? lv : lv === undefined ? rv : rT > lT ? rv : lv;
      mkt[k] = Math.max(rT, lT);
      const vj = JSON.stringify(v);
      if (vj !== JSON.stringify(lv)) { merged[k] = v; changedHere.push(k); }
      if (vj !== JSON.stringify(rv)) needPush = true;
    }
  }
  if (changedHere.length) {
    applying = true;
    for (const k of changedHere) S[k] = merged[k];
    sanitizeState(S); save(); applying = false;
    const kh = load(LS.h); for (const k of changedHere) kh[k] = hash(JSON.stringify(S[k])); store(LS.h, kh);   // als bekannt merken
  }
  store(LS.t, mkt);
  if (needPush) {
    const data = {}; for (const k of keys()) data[k] = S[k];
    const t = await push(data, mkt);
    applying = true; S.backupT = t; save(); applying = false; backupState.at = t;
  } else if (remote) backupState.at = remote.t;
  backupState.status = 'ok';
  return changedHere;
}

/** Stand vom Server übernehmen: eigene Einstellungen gelten als älter (Fahrten/Ladebuch bleiben vereinigt). */
export async function restore() {
  if (!hasAccess()) throw new Error('Kein Zugangscode');
  markChanges(); const kt = load(LS.t); for (const k of Object.keys(kt)) kt[k] = 0; store(LS.t, kt);
  return syncNow();
}
/** Jetzt sichern: eigene Einstellungen gelten als die neuesten. */
export async function backupNow() {
  if (!hasAccess()) return false;
  markChanges(); const kt = load(LS.t), now = Date.now(); for (const k of keys()) kt[k] = now; store(LS.t, kt);
  await syncNow(); return true;
}
/** Neues/gelöschtes Gerät: alles vom Server holen. */
export async function restoreIfFresh() {
  if (!hasAccess()) return false;
  if (S.backupT || S.favorites?.length || S.trips?.length || S.charges?.length) return false;
  try { await restore(); return true; } catch (e) { backupState.status = 'Fehler: ' + e.message; return false; }
}

/** onApplied(liste) – die App frischt die Anzeige auf, ohne neu zu laden. */
export function startBackup(onApplied) {
  hooks.applied = onApplied;
  try { navigator.storage?.persist?.(); } catch {}
  markChanges();
  const run = () => { if (!hasAccess()) return; syncNow().then(ch => { if (ch.length) hooks.applied?.(ch); }).catch(e => { backupState.status = 'Fehler: ' + e.message; }); };
  if (!S.backupT && !S.favorites?.length) restore().then(ch => { if (ch?.length) hooks.applied?.(ch); }).catch(() => {}); else run();
  onChange(() => { if (applying || !hasAccess()) return; clearTimeout(timer); timer = setTimeout(run, DEBOUNCE); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); else if (timer) { clearTimeout(timer); timer = null; run(); } });
  setInterval(() => { if (document.visibilityState === 'visible') run(); }, POLL);
}
