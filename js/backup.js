// Automatische Sicherung aller Daten (Einstellungen, Adressbuch, Vignetten, Ladebuch, Fahrten, Abgleich-Kennung)
// auf dem eigenen Server – Ende-zu-Ende verschlüsselt mit einem Schlüssel aus dem Zugangscode.
// Wird der Browser-Speicher gelöscht, genügt der Zugangscode (oder der persönliche Link): die App holt alles zurück.
import { S, save, sanitizeState, onChange } from './store.js';
import { serverFetch, hasAccess } from './server.js';

const SKIP = new Set(['access', 'fx', 'serverUrl', 'backupT']);   // der Code selbst, Tageskurs, Serveradresse, Merker
const MIN_GAP = 3 * 60000, DEBOUNCE = 20000;
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64 = b => { let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const sha = s => crypto.subtle.digest('SHA-256', enc.encode(s));

export const backupState = { status: '', at: 0 };
let cache = null, lastSent = '', lastAt = 0, timer = null, applying = false;

async function slot() {
  const code = S.access?.code; if (!code) return null;
  if (cache?.code === code) return cache;
  const name = hex(await sha('g6-backup:' + code));
  const k = await crypto.subtle.importKey('raw', await sha('g6-bkenc:' + code), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return cache = { code, name, k };
}
function snapshot() {
  const d = {};
  for (const [k, v] of Object.entries(S)) if (!SKIP.has(k) && v !== undefined) d[k] = v;
  let s = JSON.stringify(d);
  // Obergrenze des Servers (300 kB): notfalls die ältesten Fahrten weglassen – Einstellungen gehen immer mit
  while (s.length > 270000 && d.trips?.length > 20) { d.trips = d.trips.slice(Math.ceil(d.trips.length / 4)); s = JSON.stringify(d); }
  return s;
}
/** Sieht der Speicher frisch aus (gelöscht / neues Gerät)? Dann lohnt das Zurückholen. */
const looksFresh = () => !S.backupT && !(S.favorites?.length) && !(S.trips?.length) && !(S.charges?.length) && !Object.keys(S.vignettes || {}).length;

export async function backupNow(force = false, keepalive = false) {
  if (!hasAccess()) { backupState.status = 'kein Zugangscode'; return false; }
  const sl = await slot(); if (!sl) return false;
  const snap = snapshot();
  if (!force && snap === lastSent) return false;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sl.k, enc.encode(snap));
  const t = Date.now(), body = JSON.stringify({ t, v: 1, iv: b64(iv), ct: b64(ct) });
  const r = await serverFetch(`/sync/${sl.name}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: keepalive && body.length < 60000 });
  if (!r.ok) { backupState.status = 'Sichern fehlgeschlagen (' + r.status + ')'; return false; }
  lastSent = snap; lastAt = t; backupState.at = t; backupState.status = 'gesichert';
  applying = true; S.backupT = t; save(); applying = false;
  return true;
}

/** Sicherung holen und übernehmen. Gibt true zurück, wenn Daten übernommen wurden. */
export async function restore() {
  if (!hasAccess()) throw new Error('Kein Zugangscode');
  const sl = await slot();
  const r = await serverFetch(`/sync/${sl.name}`, { cache: 'no-store' });
  if (r.status === 404) { backupState.status = 'noch keine Sicherung'; return false; }
  if (!r.ok) throw new Error('Sicherung laden fehlgeschlagen (' + r.status + ')');
  const j = await r.json();
  const data = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, sl.k, unb64(j.ct))));
  applying = true;
  for (const [k, v] of Object.entries(data)) if (!SKIP.has(k) && Object.hasOwn(S, k)) S[k] = v;   // nur bekannte Felder
  if (S.sync) S.sync.t = 0;          // Abgleich danach frisch vom Server holen
  sanitizeState(S);
  S.backupT = j.t; save(); applying = false;
  lastSent = snapshot(); lastAt = Date.now(); backupState.at = j.t; backupState.status = 'wiederhergestellt';
  return true;
}
/** Nach dem Löschen des Speichers bzw. beim ersten Start mit Code: automatisch zurückholen */
export async function restoreIfFresh() {
  if (!hasAccess() || !looksFresh()) return false;
  try { return await restore(); } catch (e) { backupState.status = 'Fehler: ' + e.message; return false; }
}

export function startBackup(onRestored) {
  // Browser bitten, die Daten nicht von selbst zu löschen (schützt nicht vor „Website-Daten löschen“)
  try { navigator.storage?.persist?.(); } catch {}
  restoreIfFresh().then(ok => {
    if (ok) onRestored?.();
    else if (hasAccess() && !looksFresh()) { lastSent = ''; schedule(5000); }   // gleich nach dem Start einmal sichern
  });
  onChange(() => { if (!applying && hasAccess()) schedule(DEBOUNCE); });
  const flush = () => { if (timer) { clearTimeout(timer); timer = null; backupNow(false, true).catch(() => {}); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);
}
function schedule(ms) {
  clearTimeout(timer);
  const wait = Math.max(ms, lastAt + MIN_GAP - Date.now());
  timer = setTimeout(() => { timer = null; backupNow().catch(e => { backupState.status = 'Fehler: ' + e.message; }); }, wait);
}
