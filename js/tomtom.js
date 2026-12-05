// TomTom-REST-APIs (Routing, Verkehr, Suche, Ladesäulen-Belegung) + freie Ersatzdienste
import { S } from './store.js';

const TT = 'https://api.tomtom.com';
export const count = {};
function tick(name) {
  const day = new Date().toISOString().slice(0, 10);
  const k = 'g6rp.count.' + day;
  try { const c = JSON.parse(localStorage.getItem(k) || '{}'); c[name] = (c[name] || 0) + 1; localStorage.setItem(k, JSON.stringify(c)); } catch {}
}
export function todayCounts() {
  try { return JSON.parse(localStorage.getItem('g6rp.count.' + new Date().toISOString().slice(0, 10)) || '{}'); } catch { return {}; }
}
export const hasKey = () => !!S.tomtomKey;

async function getJSON(url, opts, name) {
  tick(name);
  const r = await fetch(url, opts);
  if (!r.ok) {
    let msg = r.status + '';
    try { const j = await r.json(); msg += ' ' + (j.detailedError?.message || j.error?.description || j.errorText || j.message || ''); } catch {}
    throw new Error(name + ': ' + msg);
  }
  return r.json();
}
const ll = p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

// ---------- Suche ----------
export async function search(q, near) {
  if (!q || q.length < 2) return [];
  if (hasKey()) {
    const u = new URL(`${TT}/search/2/search/${encodeURIComponent(q)}.json`);
    u.search = new URLSearchParams({ key: S.tomtomKey, typeahead: 'true', limit: '7', language: 'de-DE', ...(near ? { lat: near.lat, lon: near.lon } : {}) });
    const j = await getJSON(u, {}, 'TomTom Suche');
    return j.results.map(r => ({
      name: r.poi?.name ? `${r.poi.name}, ${r.address.freeformAddress}` : r.address.freeformAddress + (r.address.country ? ', ' + r.address.country : ''),
      lat: r.position.lat, lon: r.position.lon,
    }));
  }
  const u = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7&lang=de${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`;
  const j = await getJSON(u, {}, 'Photon');
  return j.features.map(f => {
    const p = f.properties;
    return { name: [p.name, p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.postcode, p.city, p.country].filter(Boolean).join(', '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
}
export async function reverse(p) {
  if (hasKey()) {
    const j = await getJSON(`${TT}/search/2/reverseGeocode/${ll(p)}.json?key=${S.tomtomKey}&language=de-DE`, {}, 'TomTom Suche');
    return j.addresses?.[0]?.address?.freeformAddress || ll(p);
  }
  const j = await getJSON(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lon}&lang=de`, {}, 'Photon');
  const x = j.features?.[0]?.properties || {};
  return [x.name, x.street, x.city, x.country].filter(Boolean).join(', ') || ll(p);
}

// ---------- Verbrauchsmodell ----------
export function consumptionAt(v, tempC, factor = 1) {
  const veh = S.vehicle, ms = v / 3.6;
  const aero = 0.5 * 1.2 * veh.cwA * ms ** 3, roll = veh.roll * veh.weight * 9.81 * ms;
  const pDrive = (aero + roll) / veh.eff / 1000;
  const pAux = veh.base + veh.heat * Math.max(0, 20 - (tempC ?? 15));
  return (pDrive + pAux) * 100 / v * factor; // kWh/100 km
}
function speedCurve(tempC, factor) {
  return [30, 50, 70, 90, 110, 130, 150].map(v => `${v},${consumptionAt(v, tempC, factor).toFixed(2)}`).join(':');
}

// ---------- Routing ----------
// locations: [{lat,lon}, ...] · liefert Routen mit Punkten, Anweisungen, Verbrauch je Abschnitt
export async function route(locations, o = {}) {
  const veh = S.vehicle;
  const p = new URLSearchParams({
    traffic: 'true', travelMode: 'car', routeType: o.routeType || 'fastest',
    maxAlternatives: String(o.alternatives ?? 0), instructionsType: 'text', language: 'de-DE',
    sectionType: 'traffic', routeRepresentation: 'polyline', computeTravelTimeFor: 'all',
    vehicleEngineType: 'electric',
    constantSpeedConsumptionInkWhPerHundredkm: speedCurve(o.tempC, o.factor || 1),
    vehicleWeight: String(Math.round(veh.weight)),
    accelerationEfficiency: String(veh.eff), decelerationEfficiency: String(veh.recup),
    uphillEfficiency: String(veh.eff), downhillEfficiency: String(veh.recup),
    auxiliaryPowerInkW: String(+(veh.base + veh.heat * Math.max(0, 20 - (o.tempC ?? 15))).toFixed(2)),
  });
  if (o.maxSpeed) p.set('vehicleMaxSpeed', String(o.maxSpeed));
  if (o.avoidTolls) p.append('avoid', 'tollRoads');
  if (o.departAt) p.set('departAt', o.departAt);
  if (o.heading != null && Number.isFinite(o.heading)) p.set('vehicleHeading', String(Math.round(o.heading)));
  if (!hasKey()) return routeOSRM(locations, o);
  p.set('key', S.tomtomKey);
  const url = `${TT}/routing/1/calculateRoute/${locations.map(ll).join(':')}/json?${p}`;
  const j = await getJSON(url, {}, 'TomTom Routing');
  return j.routes.map(r => {
    const points = [], legEnd = [];
    for (const leg of r.legs) { for (const q of leg.points) points.push({ lat: q.latitude, lon: q.longitude }); legEnd.push(points.length - 1); }
    return {
      source: 'TomTom',
      km: r.summary.lengthInMeters / 1000,
      sec: r.summary.travelTimeInSeconds,
      delaySec: r.summary.trafficDelayInSeconds || 0,
      kWh: r.summary.batteryConsumptionInkWh ?? null,
      legs: r.legs.map(l => ({ km: l.summary.lengthInMeters / 1000, sec: l.summary.travelTimeInSeconds, kWh: l.summary.batteryConsumptionInkWh ?? null })),
      points, legEnd,
      instructions: (r.guidance?.instructions || []).map(i => ({ off: i.routeOffsetInMeters, tsec: i.travelTimeInSeconds, msg: i.message, man: i.maneuver, street: i.street, road: (i.roadNumbers || []).join(' '), lat: i.point.latitude, lon: i.point.longitude, exit: i.exitNumber })),
      traffic: (r.sections || []).filter(s => s.sectionType === 'TRAFFIC').map(s => ({ from: s.startPointIndex, to: s.endPointIndex, delay: s.effectiveSpeedInKmh, cat: s.simpleCategory, sec: s.delayInSeconds || 0, mag: s.magnitudeOfDelay })),
    };
  });
}
async function routeOSRM(locations, o) {
  const url = `https://router.project-osrm.org/route/v1/driving/${locations.map(p => `${p.lon},${p.lat}`).join(';')}?overview=full&geometries=geojson&steps=true&alternatives=${o.alternatives ? 'true' : 'false'}`;
  const j = await getJSON(url, {}, 'OSRM');
  return j.routes.map(r => {
    const points = r.geometry.coordinates.map(c => ({ lat: c[1], lon: c[0] }));
    const km = r.distance / 1000, avg = km / (r.duration / 3600);
    const kWh = consumptionAt(Math.min(o.maxSpeed || 130, Math.max(40, avg)), o.tempC, o.factor) * km / 100;
    return { source: 'OSRM', km, sec: r.duration, delaySec: 0, kWh, legs: r.legs.map(l => ({ km: l.distance / 1000, sec: l.duration, kWh: kWh * l.distance / r.distance })), points, legEnd: [points.length - 1], instructions: [], traffic: [] };
  });
}

// ---------- Ladestationen entlang der Strecke ----------
export const searchLog = [];   // letzte Fehler/Ergebnisse der Ladesuche (für die Anzeige)
export const searchStats = { along: 0, near: 0, calls: 0, errors: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSONRetry(url, opts, name) {
  try { return await getJSON(url, opts, name); }
  catch (e) { if (/^\S+ \S*: 429|: 429/.test(e.message)) { await sleep(1200); return getJSON(url, opts, name); } throw e; }
}
const kwOK = (c, minKW) => !minKW || c.maxKW >= minKW || c.maxKW === 0;
export async function chargersAlong(points, o = {}) {
  if (!hasKey()) return chargersOverpass(points, o);
  const body = JSON.stringify({ route: { points: thin(points, 300).map(q => ({ lat: +q.lat.toFixed(5), lon: +q.lon.toFixed(5) })) } });
  const detour = String(Math.min(3600, Math.max(300, Math.round((o.maxDetourKm || 10) * 90))));
  // Mehrere Suchwörter, Ergebnisse zusammenführen (TomTom gleicht den Suchtext auch mit Namen ab)
  const variants = ['electric vehicle station', 'charging station', 'EV charging'];
  const out = new Map(); let lastErr = null;
  for (const q of variants) {
    const p = new URLSearchParams({ key: S.tomtomKey, maxDetourTime: detour, limit: '20', spreadingMode: 'plan', categorySet: '7309' });
    try {
      searchStats.calls++;
      const j = await getJSONRetry(`${TT}/search/2/searchAlongRoute/${encodeURIComponent(q)}.json?${p}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 'TomTom Ladesuche');
      (j.results || []).map(normPOI).filter(c => c && kwOK(c, o.minKW)).forEach(c => out.set(c.id, c));
    } catch (e) { lastErr = e; searchLog.push(e.message); }
    await sleep(150);
  }
  searchStats.along += out.size;
  if (!out.size && lastErr) throw lastErr;
  return [...out.values()];
}
// Ersatz: Umkreissuche an Punkten entlang der Strecke (falls die Streckensuche nichts liefert)
export async function chargersBySampling(points, o = {}) {
  const radius = Math.max(8000, (o.maxDetourKm || 10) * 1000 + 3000), step = radius * 1.7;
  const samples = [points[0]]; let acc = 0;
  for (let i = 1; i < points.length; i++) { acc += dist(points[i - 1], points[i]); if (acc >= step) { samples.push(points[i]); acc = 0; } }
  samples.push(points[points.length - 1]);
  const out = new Map();
  for (let k = 0; k < samples.length; k += 2) {
    const batch = samples.slice(k, k + 2);
    const r = await Promise.allSettled(batch.map(c => chargersNear(c, radius, o.minKW || 50)));
    await sleep(250);
    r.forEach(x => { if (x.status === 'fulfilled') x.value.forEach(c => { c.sampled = true; out.set(c.id, c); }); else searchLog.push(x.reason?.message || String(x.reason)); });
  }
  searchStats.near += out.size;
  return [...out.values()];
}
export async function chargersNear(c, radiusM = 25000, minKW = 50) {
  if (!hasKey()) return chargersOverpass([c], { radius: radiusM, minKW });
  const p = new URLSearchParams({ key: S.tomtomKey, lat: c.lat, lon: c.lon, radius: String(radiusM), categorySet: '7309', limit: '100' });
  searchStats.calls++;
  const j = await getJSONRetry(`${TT}/search/2/nearbySearch/.json?${p}`, {}, 'TomTom Umkreissuche');
  return (j.results || []).map(r => normPOI(r)).filter(c => c && kwOK(c, minKW));
}
function normPOI(r) {
  const cons = r.chargingPark?.connectors || [];
  const dc = cons.filter(c => /DC/i.test(c.currentType || '') || (c.ratedPowerKW || 0) > 43);
  const maxKW = Math.max(0, ...cons.map(c => c.ratedPowerKW || 0));
  return {
    id: r.id, name: r.poi?.name || 'Ladestation', brands: (r.poi?.brands || []).map(b => b.name),
    address: r.address?.freeformAddress || '', lat: r.position.lat, lon: r.position.lon,
    maxKW, dc: dc.length > 0, connectors: cons.map(c => ({ type: c.connectorType, kw: c.ratedPowerKW, current: c.currentType })),
    detourSec: r.detourTime ?? null, detourM: r.detourDistance ?? null,
    availId: r.dataSources?.chargingAvailability?.id || null, src: 'TomTom',
  };
}
async function chargersOverpass(points, o) {
  // Ersatz ohne TomTom-Schlüssel: OpenStreetMap, als Korridor entlang der Route (nicht als Rechteck)
  const R = Math.round(o.radius || Math.max(2000, (o.maxDetourKm || 10) * 500));
  const line = thin(points, 120).map(p => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join(',');
  const q = `[out:json][timeout:40];nwr["amenity"="charging_station"](around:${R},${line});out center tags 2000;`;
  const j = await getJSON('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q) }, 'Overpass');
  return j.elements.map(e => {
    const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    let kw = Math.max(0, ...Object.entries(t).filter(([k]) => /output|power/.test(k)).map(([, v]) => parseFloat(String(v).replace(',', '.')) || 0));
    if (kw > 1000) kw /= 1000;
    const m = String(t.name || '').match(/(\d{2,3})\s*kW/i); if (!kw && m) kw = +m[1];
    return { id: 'osm' + e.type[0] + e.id, name: t.name || t.brand || t.operator || 'Ladestation', brands: [t.operator, t.brand, t.network].filter(Boolean), address: [t['addr:street'], t['addr:housenumber'], t['addr:city']].filter(Boolean).join(' '), lat, lon, maxKW: kw, dc: /ccs|chademo/i.test(Object.keys(t).join(' ')) || kw > 43, connectors: [], detourSec: null, detourM: null, availId: null, src: 'OSM' };
  }).filter(c => c.lat != null && (!o.minKW || c.maxKW >= o.minKW || c.maxKW === 0));
}

// ---------- Belegung ----------
const availCache = new Map();
export async function availability(id, maxAgeMs = 90000) {
  if (!id || !hasKey()) return null;
  const c = availCache.get(id);
  if (c && Date.now() - c.t < maxAgeMs) return c.v;
  const j = await getJSON(`${TT}/search/2/chargingAvailability.json?key=${S.tomtomKey}&chargingAvailability=${encodeURIComponent(id)}`, {}, 'TomTom Belegung');
  let total = 0, avail = 0, occ = 0, oos = 0, unk = 0;
  const per = [];
  for (const con of j.connectors || []) {
    const cur = con.availability?.current || {};
    total += con.total || 0; avail += cur.available || 0; occ += (cur.occupied || 0) + (cur.reserved || 0); oos += cur.outOfService || 0; unk += cur.unknown || 0;
    for (const pl of con.availability?.perPowerLevel || []) per.push({ type: con.type, kw: pl.powerKW, avail: pl.available || 0, occ: (pl.occupied || 0) + (pl.reserved || 0), oos: pl.outOfService || 0, unk: pl.unknown || 0 });
  }
  const v = { total, avail, occ, oos, unk, per, at: Date.now(), known: total > 0 && unk < total };
  availCache.set(id, { t: Date.now(), v });
  return v;
}

// ---------- Wetter (Open-Meteo, ohne Schlüssel) ----------
export async function temperatureAt(p) {
  try {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lon.toFixed(3)}&current=temperature_2m,precipitation,wind_speed_10m`, {}, 'Open-Meteo');
    return { t: j.current.temperature_2m, rain: j.current.precipitation, wind: j.current.wind_speed_10m };
  } catch { return null; }
}

// ---------- Hilfen ----------
export function thin(pts, max) {
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1), out = [];
  for (let i = 0; i < max; i++) out.push(pts[Math.round(i * step)]);
  return out;
}
export function dist(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
export function tileUrl(dark) {
  if (hasKey()) return `${TT}/map/1/tile/basic/${dark ? 'night' : 'main'}/{z}/{x}/{y}.png?tileSize=256&key=${S.tomtomKey}`;
  return 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
}
export function trafficTileUrl() {
  return hasKey() ? `${TT}/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${S.tomtomKey}&tileSize=256` : null;
}
export async function testKey(k) {
  const r = await fetch(`${TT}/search/2/geocode/Bucuresti.json?key=${encodeURIComponent(k)}&limit=1`);
  return r.ok;
}

// Diagnose: zeigt roh, was TomTom bei Pitești antwortet
export async function diagnose() {
  const lines = [], A = { lat: 44.86, lon: 24.87 }, B = { lat: 44.70, lon: 25.40 }; // A1 Pitești → Richtung Bukarest
  const test = async (label, fn) => {
    try { const r = await fn(); lines.push(`✓ ${label}: ${r}`); } catch (e) { lines.push(`✗ ${label}: ${e.message}`); }
  };
  let pts = [A, B];
  await test('Routing Pitești–A1', async () => { const [r] = await route([A, B], {}); pts = r.points; return `${Math.round(r.km)} km, ${r.points.length} Punkte`; });
  for (const q of ['electric vehicle station', 'charging station', 'EV charging']) {
    await test(`Streckensuche „${q}“`, async () => {
      const p = new URLSearchParams({ key: S.tomtomKey, maxDetourTime: '600', limit: '20', spreadingMode: 'plan', categorySet: '7309' });
      const j = await getJSON(`${TT}/search/2/searchAlongRoute/${encodeURIComponent(q)}.json?${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ route: { points: thin(pts, 300).map(x => ({ lat: x.lat, lon: x.lon })) } }) }, 'Diagnose');
      const r = (j.results || []).map(normPOI);
      return `${r.length} Treffer: ` + r.slice(0, 6).map(c => `${c.name} (${Math.round(c.maxKW)} kW)`).join(', ');
    });
  }
  await test('Umkreissuche Pitești 10 km', async () => {
    const r = await chargersNear(A, 10000, 0);
    return `${r.length} Treffer, davon ≥150 kW: ${r.filter(c => c.maxKW >= 150).length} · ` + r.filter(c => c.maxKW >= 100).slice(0, 6).map(c => `${c.name} (${Math.round(c.maxKW)} kW)`).join(', ');
  });
  return lines;
}
