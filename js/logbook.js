// Fahrtenbuch und Ladebuch: eindeutige Einträge, Änderungszeit, Löschmerker, Zusammenführen.
// Grundsatz: Jeder Eintrag hat eine feste id und eine Änderungszeit mt. Beim Abgleich gewinnt je Eintrag die neuere
// Fassung; Gelöschtes wird als Löschmerker (S.deleted) mitgeschickt und kommt nicht vom anderen Gerät zurück.
// Mehrere Einträge für dieselbe Ladung (live erkannt, nachträglich erkannt, von Hand) werden zu einem zusammengelegt.
import { S, save } from './store.js';

export const LOSS = () => 1 + (S.lossPct || 0) / 100;
const rnd = () => Math.random().toString(36).slice(2, 10);
// Alte Einträge ohne id: aus dem Startzeitpunkt ableiten – so vergeben beide Geräte dieselbe id
const legacyId = (kind, x) => kind + String(x.start ?? x.t ?? 0);

/** id/mt nachrüsten, Hand-Ladungen auf „kWh im Akku + Zählerstand der Säule“ umstellen. Gibt true zurück, wenn sich etwas geändert hat. */
export function normalize(s = S) {
  let ch = false;
  if (!s.deleted || typeof s.deleted !== 'object' || Array.isArray(s.deleted)) { s.deleted = {}; ch = true; }
  for (const [kind, list] of [['t', s.trips], ['c', s.charges]]) {
    for (const x of list || []) {
      if (!x || typeof x !== 'object') continue;
      if (!x.id) { x.id = legacyId(kind, x); ch = true; }
      if (x.mt == null) { x.mt = 0; ch = true; }
    }
  }
  for (const x of s.charges || []) {
    // Von Hand eingetragene kWh sind die Zahl der Säule (mit Ladeverlust). Bisher wurden sie wie „im Akku“ behandelt.
    if (x.manual && x.meter == null) { x.meter = +x.kWh || 0; x.kWh = +(x.meter / LOSS()).toFixed(2); ch = true; }
  }
  // gelöschte Einträge entfernen; Löschmerker nur bei sehr vielen kürzen (die ältesten zuerst)
  const ids = Object.keys(s.deleted);
  if (ids.length > 3000) { ids.sort((a, b) => s.deleted[a] - s.deleted[b]).slice(0, ids.length - 3000).forEach(id => delete s.deleted[id]); ch = true; }
  for (const k of ['trips', 'charges']) {
    const before = (s[k] || []).length;
    s[k] = (s[k] || []).filter(x => x && !(s.deleted[x.id] >= (x.mt || 0)));
    if (s[k].length !== before) ch = true;
  }
  if (dedupeCharges(s)) ch = true;
  return ch;
}

export function touch(x) { x.mt = Date.now(); return x; }
export function newEntry(kind, x) { return { ...x, id: kind + Date.now().toString(36) + rnd(), mt: Date.now() }; }

export function addTrip(x) { const e = newEntry('t', x); S.trips.push(e); S.trips.sort((a, b) => a.start - b.start); return e; }
export function addCharge(x) { const e = newEntry('c', x); S.charges.push(e); S.charges.sort((a, b) => a.start - b.start); dedupeCharges(S); return S.charges.find(c => c.id === e.id) || mergedInto(e.id); }
const mergedInto = id => S.charges.find(c => (c.mergedIds || []).includes(id));

export function removeEntry(kind, id) {
  const k = kind === 't' ? 'trips' : 'charges';
  const i = S[k].findIndex(x => x.id === id); if (i < 0) return false;
  const x = S[k][i];
  S.deleted[id] = Date.now();
  for (const m of x.mergedIds || []) S.deleted[m] = Date.now();
  S[k].splice(i, 1); save(); return true;
}

// Wie „gut“ ist eine Fassung – bei gleicher Änderungszeit gewinnt die korrigierte/vollständigere
const richness = x => (x.edited ? 8 : 0) + (x.note ? 4 : 0) + (x.manual ? 2 : 0) + (x.cost ? 1 : 0) + (x.km || 0) / 1e4 + (x.kWh || 0) / 1e5;

/** Zwei Listen eines Geräts je Eintrag zusammenführen. */
export function mergeEntries(a = [], b = [], deleted = {}) {
  const m = new Map();
  for (const x of [...a, ...b]) {
    if (!x) continue;
    const id = x.id; const y = m.get(id);
    if (!y) { m.set(id, x); continue; }
    const xm = x.mt || 0, ym = y.mt || 0;
    if (xm > ym || (xm === ym && richness(x) > richness(y))) m.set(id, x);
  }
  return [...m.values()].filter(x => !(deleted[x.id] >= (x.mt || 0))).sort((x, y) => (x.start || 0) - (y.start || 0));
}
export function mergeDeleted(a = {}, b = {}) { const r = { ...(a || {}) }; for (const [k, v] of Object.entries(b || {})) r[k] = Math.max(r[k] || 0, v); return r; }

// ---------- Eine Ladung, mehrere Einträge → einer ----------
const rank = x => (x.manual || x.edited ? 3 : x.guessed ? 1 : 2);
const kmBetween = (a, b) => {
  if (a.lat == null || b.lat == null) return 0;
  const R = 6371, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2));
};
const span = x => [x.start - 20 * 60000, Math.max(x.end || x.start, x.start) + 20 * 60000];
const overlap = (a, b) => { const [a0, a1] = span(a), [b0, b1] = span(b); return a0 <= b1 && b0 <= a1 && kmBetween(a, b) < 2; };

export function dedupeCharges(s = S) {
  const list = (s.charges || []).slice().sort((a, b) => a.start - b.start);
  const groups = [];
  for (const x of list) {
    const g = groups.find(g => g.some(y => overlap(x, y)));
    if (g) g.push(x); else groups.push([x]);
  }
  if (groups.every(g => g.length === 1)) return false;
  const out = [];
  for (const g of groups) {
    if (g.length === 1) { out.push(g[0]); continue; }
    // Basis: von Hand/korrigiert vor live vor nachträglich erkannt; bei Gleichstand die früheste (stabil auf beiden Geräten)
    g.sort((a, b) => rank(b) - rank(a) || a.start - b.start || String(a.id).localeCompare(String(b.id)));
    const base = g[0], live = g.filter(x => !x.manual && !x.guessed), meas = live.length ? live : g.filter(x => x.socFrom != null);
    const m = { ...base };
    // Messwerte (Akkustand, Zeiten, Leistung, Ort) aus der OBD-Erkennung, Menge/Kosten/Name von der Hand-Angabe
    if (meas.length) {
      const f = meas.reduce((a, b) => (a.start <= b.start ? a : b)), l = meas.reduce((a, b) => ((a.end || a.start) >= (b.end || b.start) ? a : b));
      if (f.socFrom != null) m.socFrom = f.socFrom;
      if (l.socTo != null) m.socTo = l.socTo;
      if (!base.manual) { m.start = f.start; m.end = l.end; }
      else if (base.start === base.end) { m.start = f.start; m.end = l.end; }   // Hand-Eintrag ohne Dauer: Zeiten der Messung
    }
    m.maxKW = Math.max(...g.map(x => x.maxKW || 0));
    for (const k of ['lat', 'lon']) if (m[k] == null) m[k] = g.find(x => x[k] != null)?.[k];
    if (!m.name || /^andere$/i.test(m.name)) m.name = g.map(x => x.name).find(n => n && !/^andere$/i.test(n)) || m.name || '';
    if (!base.manual && !base.edited) {
      // nur Messungen: größte Menge / längste Spanne
      m.kWh = Math.max(...g.map(x => x.kWh || 0));
      m.cost = Math.max(...g.map(x => x.cost || 0));
    }
    m.home = g.some(x => x.home); if (m.home) m.provider = 'home';
    delete m.guessed; if (g.every(x => x.guessed)) m.guessed = true;
    m.mergedIds = [...new Set([...(base.mergedIds || []), ...g.slice(1).flatMap(x => [x.id, ...(x.mergedIds || [])])])];
    m.mt = Math.max(...g.map(x => x.mt || 0)) + 1;   // auf beiden Geräten gleich
    s.deleted = s.deleted || {};
    for (const x of g.slice(1)) s.deleted[x.id] = Math.max(s.deleted[x.id] || 0, m.mt);
    out.push(m);
  }
  s.charges = out.sort((a, b) => a.start - b.start);
  return true;
}

/** Netz-kWh (laut Säule) einer Ladung */
export const meterKWh = x => (x.meter != null ? x.meter : (x.kWh || 0) * LOSS());
