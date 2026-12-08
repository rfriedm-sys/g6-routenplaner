// Parken am Ziel: öffentliche Parkplätze, Parkhäuser und Tiefgaragen aus OpenStreetMap (Overpass, kostenlos)
import { S } from './store.js';
import { dist } from './tomtom.js';

const TYPE = { 'multi-storey': 'house', underground: 'under', rooftop: 'house', surface: 'lot', street_side: 'street', lane: 'street' };
const NAME = { house: ['Parkhaus', 'Car park'], under: ['Tiefgarage', 'Underground'], lot: ['Parkplatz', 'Car park'], street: ['Straßenrand', 'Street'] };
export const typeName = t => NAME[t]?.[S.uiLang === 'en' ? 1 : 0] || t;

// Öffentliche Overpass-Server (gleiche OpenStreetMap-Daten): der Hauptserver ist abends oft überlastet (502/429)
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const memo = new Map();
async function overpass(q) {
  const hit = memo.get(q); if (hit && Date.now() - hit.t < 30 * 60000) return hit.j;
  let last;
  // 1) über den eigenen Server (probiert mehrere Overpass-Server, wiederholt, speichert zwischen)
  try {
    const { serverFetch, hasAccess } = await import('./server.js');
    if (hasAccess()) {
      const r = await serverFetch('/osm', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: q });
      if (r.ok) { const j = await r.json(); memo.set(q, { t: Date.now(), j }); return j; }
      last = new Error((await r.json().catch(() => ({}))).error || 'Server ' + r.status);
    }
  } catch (e) { last = e; }
  // 2) direkt
  for (const u of SERVERS) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 9000);
    try {
      const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ac.signal });
      if (!r.ok) { last = new Error('OpenStreetMap-Server ' + r.status); continue; }
      const j = await r.json(); memo.set(q, { t: Date.now(), j }); return j;
    } catch (e) { last = e.name === 'AbortError' ? new Error('OpenStreetMap antwortet nicht') : e; }
    finally { clearTimeout(to); }
  }
  throw new Error((last?.message || (S.uiLang === 'en' ? 'OpenStreetMap not reachable' : 'OpenStreetMap nicht erreichbar')) + (S.uiLang === 'en' ? ' – try again later' : ' – später erneut versuchen'));
}
// Hauptquelle: Nominatim (offizielle OpenStreetMap-Ortssuche) – schnell und zuverlässig; höchstens 1 Abfrage je Sekunde,
// darum Zwischenspeicher und ein einfacher Takt.
let lastNom = 0;
async function nominatim(p, radius) {
  const dLat = radius / 111000 * 1.15, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
  const vb = [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(x => x.toFixed(5)).join(',');
  const u = `https://nominatim.openstreetmap.org/search?q=[parking]&format=jsonv2&viewbox=${vb}&bounded=1&limit=50&extratags=1&accept-language=${S.uiLang === 'en' ? 'en' : 'de'}`;
  const hit = memo.get(u); if (hit && Date.now() - hit.t < 30 * 60000) return hit.j;
  const wait = lastNom + 1100 - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastNom = Date.now();
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(u, { signal: ac.signal });
    if (!r.ok) throw new Error('Nominatim ' + r.status);
    const arr = await r.json();
    // in die Form der Overpass-Antwort bringen, damit die Auswertung gleich bleibt
    const j = { elements: arr.filter(x => x.type === 'parking' || x.category === 'amenity').map(x => ({ type: x.osm_type, id: x.osm_id, lat: +x.lat, lon: +x.lon, tags: { amenity: 'parking', name: x.name || undefined, ...(x.extratags || {}) } })) };
    memo.set(u, { t: Date.now(), j });
    return j;
  } finally { clearTimeout(to); }
}

/** Parkplätze um p (Radius in m), sortiert nach Fußweg. Private und Kundenparkplätze werden ausgelassen. */
export async function parkingNear(p, radius = 1000) {
  const q = `[out:json][timeout:12];nwr["amenity"="parking"](around:${radius},${p.lat.toFixed(5)},${p.lon.toFixed(5)});out center tags 150;`;
  let j;
  try { j = await nominatim(p, radius); if (!j.elements.length) throw new Error('leer'); }
  catch { j = await overpass(q); }            // Ersatz: Overpass über den eigenen Server bzw. direkt
  const out = [];
  for (const e of j.elements || []) {
    const tg = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null) continue;
    if (/^(private|no|customers|delivery|residents|permit)$/.test(tg.access || '')) continue;
    const type = TYPE[tg.parking] || 'lot';
    const cap = parseInt(tg.capacity, 10);
    if (type === 'lot' && cap > 0 && cap < 5) continue;          // Mini-Flächen weglassen
    const air = dist(p, { lat, lon });
    if (air > radius * 1.1) continue;
    out.push({
      id: e.type + e.id, lat, lon, type, name: tg.name || tg.operator || typeName(type),
      fee: tg.fee === 'yes' ? true : tg.fee === 'no' ? false : null,
      capacity: cap > 0 ? cap : null, hours: tg.opening_hours || null, maxheight: tg.maxheight || null,
      charging: parseInt(tg['capacity:charging'], 10) > 0, operator: tg.operator || null,
      walkM: Math.round(air * 1.25), walkMin: Math.max(1, Math.round(air * 1.25 / 80)),
    });
  }
  // gleiche Anlage doppelt (Fläche + Eingang): nur die nähere behalten
  const res = [];
  for (const x of out.sort((a, b) => a.walkM - b.walkM)) if (!res.some(y => dist(x, y) < 40 && y.type === x.type)) res.push(x);
  return res;
}
/** Ladesäulen aus Ampwhere an Parkplätze hängen (≤ 80 m) */
export async function attachCharging(list) {
  try {
    const A = await import('./ampwhere.js');
    if (!list.length) return list;
    const c = list[0], chs = await A.ampNear(c, 2, 0);
    for (const x of list) {
      const near = chs.filter(ch => dist(ch, x) < 80);
      if (near.length) { x.charging = true; x.chargers = near; x.free = near.reduce((a, ch) => a + (ch.avail?.known ? ch.avail.avail : 0), 0); x.total = near.reduce((a, ch) => a + (ch.avail?.total || 0), 0); }
    }
  } catch {}
  return list;
}
