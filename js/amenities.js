// Was gibt es am Ladestopp? Essen, Café, WC, Einkaufen in Gehweite (OpenStreetMap).
// Eine Abfrage für alle Stopps über den eigenen Server (Overpass, 7 Tage zwischengespeichert); sonst Nominatim je Stopp.
import { dist } from './tomtom.js';

const memo = new Map();
const CAT = t => t.amenity === 'restaurant' ? 'food' : t.amenity === 'fast_food' ? 'fast' : t.amenity === 'cafe' ? 'cafe' : t.amenity === 'toilets' ? 'wc'
  : /^(supermarket|convenience)$/.test(t.shop || '') ? 'shop' : t.amenity === 'fuel' ? 'fuel' : null;

export async function amenitiesAt(points, radius = 350) {
  const key = points.map(p => p.lat.toFixed(4) + ',' + p.lon.toFixed(4)).join('|') + '|' + radius;
  if (memo.has(key)) return memo.get(key);
  const q = '[out:json][timeout:15];(' + points.map(p => {
    const a = `(around:${radius},${p.lat.toFixed(5)},${p.lon.toFixed(5)})`;
    return `nwr[amenity~"^(restaurant|fast_food|cafe|toilets|fuel)$"]${a};nwr[shop~"^(supermarket|convenience)$"]${a};`;
  }).join('') + ');out center tags 400;';
  let els = null;
  try {
    const { serverFetch, hasAccess } = await import('./server.js');
    if (hasAccess()) { const r = await serverFetch('/osm', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: q }); if (r.ok) els = (await r.json()).elements; }
  } catch {}
  if (!els) els = await nominatimFallback(points, radius);
  const res = points.map(p => {
    const out = { food: [], fast: [], cafe: [], wc: [], shop: [], fuel: [] };
    for (const e of els || []) {
      const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, c = CAT(t);
      if (!c || lat == null) continue;
      const d = dist(p, { lat, lon }); if (d > radius) continue;
      out[c].push({ name: t.name || t.brand || '', d: Math.round(d * 1.25), hours: t.opening_hours || null });
    }
    for (const k in out) out[k].sort((a, b) => a.d - b.d);
    // Tankstellen haben fast immer WC und Snacks
    if (!out.wc.length && out.fuel.length) out.wcAtFuel = true;
    return out;
  });
  memo.set(key, res);
  return res;
}
// Ersatz, wenn Overpass nicht antwortet: Nominatim (höchstens 1 Abfrage/s) – nur Essen und Einkaufen
async function nominatimFallback(points, radius) {
  const els = [];
  for (const p of points.slice(0, 4)) {
    for (const [q, tag] of [['[restaurant]', { amenity: 'restaurant' }], ['[supermarket]', { shop: 'supermarket' }]]) {
      const dLat = radius / 111000, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
      const vb = [p.lon - dLon, p.lat + dLat, p.lon + dLon, p.lat - dLat].map(x => x.toFixed(5)).join(',');
      try {
        await new Promise(r => setTimeout(r, 1100));
        const arr = await (await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&viewbox=${vb}&bounded=1&limit=10`)).json();
        arr.forEach(x => els.push({ lat: +x.lat, lon: +x.lon, tags: { ...tag, name: x.name } }));
      } catch {}
    }
  }
  return els;
}
