// Offizielle Ladedaten nach AFIR (Nationale Zugangspunkte). Täglich per GitHub Action nach data/ geladen.
// Aktuell: Griechenland. Weitere Länder folgen, sobald sie offene Daten veröffentlichen.
import { dist } from './tomtom.js';
import { S } from './store.js';

const SETS = [{ cc: 'GR', url: 'data/prices-gr.json', label: 'Griechenland (offiziell)', bbox: [34.7, 19.3, 41.8, 29.7] }];
const cache = {};
export const officialMeta = {};

async function loadSet(s) {
  if (!cache[s.cc]) cache[s.cc] = fetch(s.url, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(j => {
    if (!j) return [];
    officialMeta[s.cc] = j.meta;
    return j.stations.map(x => ({ ...x, lat: x.la, lon: x.lo }));
  }).catch(() => []);
  return cache[s.cc];
}
const inBox = (p, b) => p.lat >= b[0] && p.lat <= b[2] && p.lon >= b[1] && p.lon <= b[3];
const setsFor = pts => SETS.filter(s => pts.some(p => inBox(p, s.bbox)));

function toCharger(x, s) {
  return {
    id: 'gov' + s.cc + x.id, name: x.n || x.op || 'Ladestation', brands: [x.op].filter(Boolean),
    address: [x.a, x.c].filter(Boolean).join(', '), lat: x.lat, lon: x.lon, maxKW: x.kw, dc: x.dc,
    connectors: [], detourSec: null, detourM: null, availId: null, src: s.label, sampled: true,
    official: offOf(x, s),
  };
}
function offOf(x, s) {
  return { dc: x.pd, ac: x.pa, perHour: x.pt, perSession: x.pf, cur: 'EUR', src: s.label, points: x.tot, op: x.op, upd: officialMeta[s.cc]?.updated };
}

/** Offizielle Stationen entlang einer Strecke (Abstand zur Linie ≤ maxKm) */
export async function officialAlong(points, { minKW = 0, maxKm = 3 } = {}) {
  const out = [];
  for (const s of setsFor(points)) {
    const all = await loadSet(s);
    const step = Math.max(1, Math.floor(points.length / 2000)), pts = points.filter((_, i) => i % step === 0);
    const lat = pts.map(p => p.lat), lon = pts.map(p => p.lon), pad = maxKm / 90;
    const bb = [Math.min(...lat) - pad, Math.min(...lon) - pad, Math.max(...lat) + pad, Math.max(...lon) + pad];
    for (const x of all) {
      if (x.kw < minKW || !inBox(x, bb)) continue;
      if (pts.some(p => dist(p, x) <= maxKm * 1000)) out.push(toCharger(x, s));
    }
  }
  return out;
}
/** Offizielle Stationen im Umkreis */
export async function officialNear(p, rKm, minKW = 0) {
  const out = [];
  for (const s of setsFor([p])) for (const x of await loadSet(s)) if (x.kw >= minKW && dist(p, x) <= rKm * 1000) out.push(toCharger(x, s));
  return out;
}
/** Preise/Daten an bereits gefundene Stationen hängen (nächster offizieller Eintrag ≤ 120 m, passend DC/AC) */
export async function attachOfficial(list) {
  if (!list.length) return list;
  for (const s of setsFor(list)) {
    const all = await loadSet(s);
    for (const c of list) {
      if (c.official || !inBox(c, s.bbox)) continue;
      let best = null, bd = 120;
      for (const x of all) {
        if (Math.abs(x.lat - c.lat) > 0.002 || Math.abs(x.lon - c.lon) > 0.003) continue;
        const d = dist(c, x) + (c.dc && !x.pd ? 80 : 0);
        if (d < bd) { bd = d; best = x; }
      }
      if (best) c.official = offOf(best, s);
    }
  }
  return list;
}

/** Kurzer Stand für die Einstellungen */
export async function officialStatus() {
  const rows = [];
  for (const s of SETS) {
    const all = await loadSet(s), m = officialMeta[s.cc];
    if (!m) { rows.push(`${s.label}: nicht geladen`); continue; }
    const dc = all.filter(x => x.pd && x.kw >= 100).map(x => x.pd).sort((a, b) => a - b);
    const med = dc.length ? dc[Math.floor(dc.length / 2)].toFixed(2).replace('.', ',') : '–';
    { const en = S.uiLang === 'en'; rows.push(`<b>${s.label}</b>: ${m.count} ${en ? 'stations with price · DC ≥ 100 kW typically' : 'Stationen mit Preis · Schnelllader ≥ 100 kW typisch'} ${med} €/kWh · ${en ? 'as of' : 'Stand'} ${new Date(m.updated).toLocaleString(en ? 'en-GB' : 'de-DE', { dateStyle: 'short', timeStyle: 'short' })}`); }
  }
  return rows.join('<br>');
}
