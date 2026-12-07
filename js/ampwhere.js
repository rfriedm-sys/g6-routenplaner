// Ampwhere (mit Erlaubnis, nicht kommerziell): Stationen, Preise je Ladepunkt und Live-Belegung
// für RO, BG, GR, HU, MD, RS – über den eigenen Server geladen (Ampwhere wünscht keinen Direktzugriff aus der App).
import { serverUrl, serverFetch, hasAccess } from './server.js';
import { dist } from './tomtom.js';

const BOX = { ro: [43.6, 20.2, 48.3, 29.8], bg: [41.2, 22.3, 44.3, 28.7], gr: [34.7, 19.3, 41.8, 29.7], hu: [45.7, 16.1, 48.6, 22.9], md: [45.4, 26.6, 48.5, 30.2], rs: [42.2, 18.8, 46.2, 23.1] };
const TTL = 60000;
const cache = {};          // cc → { t, list, prov }
const inBox = (p, b) => p.lat >= b[0] && p.lat <= b[2] && p.lon >= b[1] && p.lon <= b[3];
export const ampCountries = pts => Object.keys(BOX).filter(cc => pts.some(p => inBox(p, BOX[cc])));

async function load(cc, maxAge = TTL) {
  const c = cache[cc];
  if (c && Date.now() - c.t < maxAge) return c;
  if (c?.pending) return c.pending;
  const base = await serverUrl(); if (!base || !hasAccess()) return { list: [] };
  const pending = serverFetch(`/amp/${cc}`, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('Ampwhere HTTP ' + r.status); return r.json(); }).then(j => {
    const prov = j.providers_data || {};
    const v = { t: Date.now(), list: (j.data || []).map(l => norm(l, prov)).filter(Boolean) };
    cache[cc] = v; return v;
  }).catch(e => { if (cache[cc]) cache[cc].pending = null; load.error = e.message; return cache[cc] || { list: [] }; });
  cache[cc] = { ...(c || { t: 0, list: [] }), pending };
  return pending;
}

function availOf(l) {
  let avail = 0, occ = 0, oos = 0, unk = 0; const per = {};
  for (const c of l.chargers || []) {
    const s = c.status;
    if (s === 'AVAILABLE') avail++; else if (s === 'IN_USE' || s === 'CHARGING' || s === 'RESERVED') occ++; else if (s === 'UNAVAILABLE' || s === 'OUTOFORDER') oos++; else unk++;
    const k = Math.round(c.power || 0); per[k] = per[k] || { kw: k, avail: 0, occ: 0, oos: 0, unk: 0 };
    per[k][s === 'AVAILABLE' ? 'avail' : (s === 'IN_USE' || s === 'CHARGING' || s === 'RESERVED') ? 'occ' : (s === 'UNAVAILABLE' || s === 'OUTOFORDER') ? 'oos' : 'unk']++;
  }
  const total = (l.chargers || []).length;
  return { total, avail, occ, oos, unk, per: Object.values(per).sort((a, b) => b.kw - a.kw), at: Date.now(), known: total > 0 && unk < total, src: 'Ampwhere' };
}
const isDC = c => String(c.current_type || '').toLowerCase() === 'dc';   // Ampwhere schreibt mal 'dc', mal 'DC'
function priceOf(l, dc) {
  const cs = (l.chargers || []).filter(c => c.price?.value > 0 && (dc == null || isDC(c) === dc));
  if (!cs.length) return null;
  const best = cs.reduce((a, b) => (b.power > a.power || (b.power === a.power && b.price.value < a.price.value)) ? b : a);
  return { price: best.price.value, cur: best.price.currency || 'RON', perHour: best.price.value_per_h || 0, pre: best.price.value_pre || 0 };
}
function norm(l, prov) {
  const [lat, lon] = l.coordinates || []; if (lat == null) return null;
  const chs = l.chargers || [];
  const maxKW = Math.max(0, ...chs.map(c => c.power || 0));
  const op = prov[l.provider_id]?.name || '';
  return {
    id: 'amp' + l.uid, ampUid: l.uid, name: l.name || op || 'Ladestation', brands: [op].filter(Boolean),
    address: l.address || '', lat, lon, maxKW, dc: chs.some(isDC),
    connectors: chs.map(c => ({ type: c.connector?.type || '', kw: c.power, current: (c.current_type || '').toUpperCase(), n: 1 })),
    detourSec: null, detourM: null, availId: null, src: 'Ampwhere', sampled: true,
    avail: availOf(l), ampPrice: { dc: priceOf(l, true), ac: priceOf(l, false) }, ampCountry: l.country,
  };
}

/** Stationen entlang einer Strecke */
export async function ampAlong(points, { minKW = 0, maxKm = 3 } = {}) {
  const out = [];
  const step = Math.max(1, Math.floor(points.length / 2000)), pts = points.filter((_, i) => i % step === 0);
  const lat = pts.map(p => p.lat), lon = pts.map(p => p.lon), pad = maxKm / 90;
  const bb = [Math.min(...lat) - pad, Math.min(...lon) - pad, Math.max(...lat) + pad, Math.max(...lon) + pad];
  const sets = await Promise.all(ampCountries(pts).map(cc => load(cc)));
  for (const s of sets) for (const x of s.list) {
    if (x.maxKW < minKW || !inBox(x, bb)) continue;
    if (pts.some(p => dist(p, x) <= maxKm * 1000)) out.push({ ...x });
  }
  return out;
}
export async function ampNear(p, rKm, minKW = 0) {
  const sets = await Promise.all(ampCountries([p]).map(cc => load(cc)));
  return sets.flatMap(s => s.list.filter(x => x.maxKW >= minKW && dist(p, x) <= rKm * 1000).map(x => ({ ...x })));
}
/** Belegung und Preis an Stationen aus anderen Quellen hängen (gleicher Ort ≤ 120 m) */
export async function attachAmp(list) {
  const ccs = ampCountries(list); if (!ccs.length) return list;
  const all = (await Promise.all(ccs.map(cc => load(cc)))).flatMap(s => s.list);
  for (const c of list) {
    if (c.ampUid) continue;
    let best = null, bd = 120;
    for (const x of all) {
      if (Math.abs(x.lat - c.lat) > 0.002 || Math.abs(x.lon - c.lon) > 0.003) continue;
      const d = dist(c, x) + (c.dc && !x.dc ? 80 : 0);
      if (d < bd) { bd = d; best = x; }
    }
    if (best) { c.ampUid = best.ampUid; c.ampPrice = best.ampPrice; c.ampCountry = best.ampCountry; c.avail = best.avail; }
  }
  return list;
}
/** Hat die Station eine Live-Belegung (Ampwhere oder TomTom)? */
export const hasLive = c => !!(c?.ampUid || c?.availId);
/** Aktuelle Belegung holen – Ampwhere, sonst TomTom */
export async function liveAvail(c, maxAge = TTL) {
  if (c.ampUid) {
    const cc = (c.ampCountry || ampCountries([c])[0] || '').toLowerCase();
    const s = await load(cc, maxAge);
    const x = s.list.find(y => y.ampUid === c.ampUid);
    if (x) { c.ampPrice = x.ampPrice; return x.avail; }
  }
  if (c.availId) { const TT = await import('./tomtom.js'); return TT.availability(c.availId, maxAge); }
  return c.avail || null;
}

/** Typische Preise je Anbieter aus Ampwhere (Median über alle Stationen eines Landes) */
export async function ampProviderPrices(cc = 'ro') {
  const { providerOf } = await import('./store.js');
  const s = await load(cc, 10 * 60000);
  const by = {};
  for (const x of s.list) {
    const pid = providerOf(x.name, x.brands).id; if (pid === 'other') continue;
    const b = by[pid] = by[pid] || { dc: [], ac: [], ph: [], cur: null, n: 0 };
    b.n++;
    const d = x.ampPrice?.dc, a = x.ampPrice?.ac;
    if (d?.price && x.maxKW >= 50) { b.dc.push(d.price); b.cur = b.cur || d.cur; if (d.perHour) b.ph.push(d.perHour); }
    if (a?.price) { b.ac.push(a.price); b.cur = b.cur || a.cur; }
  }
  const med = v => { if (!v.length) return null; v.sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
  const out = {};
  for (const [pid, b] of Object.entries(by)) if (b.dc.length || b.ac.length) out[pid] = { dc: med(b.dc), ac: med(b.ac), perHour: med(b.ph), cur: b.cur || 'RON', n: b.n, nDc: b.dc.length, min: b.dc.length ? Math.min(...b.dc) : null, max: b.dc.length ? Math.max(...b.dc) : null };
  return out;
}
/** Anbieter-Tarife mit den aktuellen Ampwhere-Preisen füllen – außer bei Anbietern, die du von Hand festgelegt hast */
export async function applyAmpTariffs(force = false) {
  const { S, save } = await import('./store.js');
  if (!force && (!S.ampAuto || Date.now() - (S.ampAt || 0) < 12 * 3600e3)) return null;
  const pr = await ampProviderPrices('ro');
  const changed = [];
  for (const [pid, v] of Object.entries(pr)) {
    const t = S.providers[pid]; if (!t || t.src === 'manual') continue;
    const price = v.dc ?? v.ac; if (!price) continue;
    if (t.price !== price || t.cur !== v.cur) changed.push(pid);
    t.price = price; t.cur = v.cur; if (v.ac && v.dc) t.ac = v.ac; t.src = 'ampwhere';
  }
  S.ampAt = Date.now(); S.ampPrices = pr; save();
  return { pr, changed };
}
/** Länderdaten im Hintergrund vorladen (beim Start der Planung) */
export function ampPrefetch(pts) { ampCountries(pts.filter(Boolean)).forEach(cc => load(cc).catch?.(() => {})); }
/** Liegt die ganze Strecke in Ländern mit Ampwhere-Daten? Dann braucht es keine (teure) TomTom-Ladersuche. */
export function ampCovers(points) {
  if (!hasAccess()) return false;
  const step = Math.max(1, Math.floor(points.length / 200));
  for (let i = 0; i < points.length; i += step) if (!Object.values(BOX).some(b => inBox(points[i], b))) return false;
  return true;
}
