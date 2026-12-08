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
// Photon ist kostenlos, aber manchmal sehr langsam: höchstens 3,5 s warten; nach einem Aussetzer 5 min nicht mehr fragen
let photonDownUntil = 0;
async function photonSearch(q, near) {
  if (Date.now() < photonDownUntil) return [];
  const u = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7&lang=de${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`;
  let j;
  try { j = await getJSON(u, { signal: AbortSignal.timeout(3500) }, 'Photon'); }
  catch (e) { photonDownUntil = Date.now() + 5 * 60000; throw e; }
  return j.features.map(f => {
    const p = f.properties;
    return { name: [p.name, p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.postcode, p.city, p.country].filter(Boolean).join(', '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
}
// ---------- Adresssuche ----------
// 1) eigene Orte (Favoriten, zuletzt angefahren) · 2) TomTom Places Search (neue API, eigenes Kontingent: 10.000 Vorschläge
// und 5.000 Details im Monat) · 3) Photon (OpenStreetMap). Koordinaten von TomTom erst beim Auswählen (placeDetails).
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ș]/g, 's').replace(/[ț]/g, 't');
let placesBlockedUntil = 0, placesSession = null, placesSessionAt = 0;
export const placesBlocked = () => Date.now() < placesBlockedUntil;
function ownPlaces(q) {
  const f = fold(q).split(/\s+/).filter(Boolean);
  const all = [...(S.favorites || []).map(x => ({ ...x, own: 'fav' })), ...(S.recent || []).map(x => ({ ...x, own: 'recent' }))];
  const seen = new Set();
  return all.filter(x => { const h = fold(x.name + ' ' + (x.addr || '')); return f.every(w => h.includes(w)); })
    .filter(x => { const k = x.lat.toFixed(4) + x.lon.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 4).map(x => ({ name: x.name + (x.addr && !x.addr.startsWith(x.name) ? ', ' + x.addr : ''), lat: x.lat, lon: x.lon, own: x.own }));
}
async function placesSuggest(q, near) {
  if (!hasKey() || placesBlocked() || q.length < 3) return [];
  if (!placesSession || Date.now() - placesSessionAt > 120000) placesSession = crypto.randomUUID?.() || String(Math.random()).slice(2);
  placesSessionAt = Date.now();
  const pt = near ? { type: 'point', coordinates: [near.lon, near.lat] } : null;
  const r = await fetch('https://api.tomtom.com/maps/orbis/places/suggest', {
    method: 'POST',
    headers: { 'TomTom-Api-Key': S.tomtomKey, 'TomTom-Api-Version': '3', Attributes: 'results', 'Content-Type': 'application/json', 'Accept-Language': S.uiLang === 'en' ? 'en-GB' : 'de-DE', 'Session-Id': placesSession },
    body: JSON.stringify({ query: q, maxResults: 7, ...(pt ? { origin: pt, preferences: { geometry: pt } } : {}), filters: { types: ['poi', 'address', 'street', 'area'] } }),
  });
  if (r.status === 403 || r.status === 429) { placesBlockedUntil = Date.now() + 30 * 60000; throw new Error('TomTom Places ' + r.status); }
  if (!r.ok) throw new Error('TomTom Places ' + r.status);
  const j = await r.json();
  return (j.results || []).filter(x => x.id && x.more?.operation === 'details').map(x => {
    const pp = Object.fromEntries((x.more.pathParameters || []).map(p => [p.parameter, p.argument]));
    return { name: [x.title, ...(x.subtitles || []).slice(0, 2)].filter(Boolean).join(', '), ttType: pp.type, ttId: pp.id, km: x.distanceInMeters != null ? x.distanceInMeters / 1000 : null };
  });
}
/** Koordinaten für einen TomTom-Vorschlag holen (1 Details-Abfrage, erst beim Auswählen) */
export async function placeDetails(item) {
  if (item.lat != null) return item;
  const r = await fetch(`https://api.tomtom.com/maps/orbis/places/details/${encodeURIComponent(item.ttType || 'pois')}/${encodeURIComponent(item.ttId)}`, {
    headers: { 'TomTom-Api-Key': S.tomtomKey, 'TomTom-Api-Version': '3', Attributes: 'position,title,address', Accept: 'application/json', 'Accept-Language': S.uiLang === 'en' ? 'en-GB' : 'de-DE', ...(placesSession ? { 'Session-Id': placesSession } : {}) },
  });
  if (!r.ok) throw new Error('TomTom Places Details ' + r.status);
  const j = await r.json(), c = j.position?.coordinates;
  if (!c) throw new Error('Keine Koordinaten');
  return { ...item, lat: c[1], lon: c[0], addr: item.name };
}
// onPartial(liste): Zwischenstand, sobald eine Quelle geantwortet hat – eigene Orte sofort, dann TomTom, dann Photon.
// So bremst ein langsamer Dienst die Vorschläge nicht aus.
export async function search(q, near, allowTomTom = true, onPartial) {
  if (!q || q.length < 2) return [];
  const own = ownPlaces(q);
  const norm = s => fold(s).replace(/[^a-z0-9]/g, '').slice(0, 24);
  let tt = [], ph = [];
  const merged = () => {
    const seen = new Set(own.map(x => norm(x.name))), out = [...own];
    for (const x of [...tt, ...ph]) { const k = norm(x.name); if (seen.has(k)) continue; seen.add(k); out.push(x); }
    return out;
  };
  if (own.length) onPartial?.(merged().slice(0, 10));
  await Promise.all([
    placesSuggest(q, near).then(r => { tt = r; onPartial?.(merged().slice(0, 10)); }).catch(e => console.warn(e.message)),
    photonSearch(q, near).then(r => { ph = r; onPartial?.(merged().slice(0, 10)); }).catch(e => console.warn('Photon', e.message)),
  ]);
  const out = merged();
  if (out.length || !allowTomTom || !hasKey() || searchBlocked()) return out.slice(0, 10);
  // letzter Versuch: ältere TomTom-Suche (eigenes, kleines Kontingent)
  try {
    const u = new URL(`${TT}/search/2/search/${encodeURIComponent(q)}.json`);
    u.search = new URLSearchParams({ key: S.tomtomKey, typeahead: 'true', limit: '7', language: 'de-DE', ...(near ? { lat: near.lat, lon: near.lon } : {}) });
    const j = await getJSON(u, {}, 'TomTom Suche');
    return j.results.map(r => ({ name: r.poi?.name ? `${r.poi.name}, ${r.address.freeformAddress}` : r.address.freeformAddress + (r.address.country ? ', ' + r.address.country : ''), lat: r.position.lat, lon: r.position.lon }));
  } catch (e) { if (/: 403 /.test(e.message)) blockSearch(); return []; }
}
export async function reverse(p) {
  const photon = async () => {   // kostenlos, aber höchstens 3,5 s warten; nach Aussetzer 5 min Pause
    if (Date.now() < photonDownUntil) return '';
    try {
      const j = await getJSON(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lon}&lang=de`, { signal: AbortSignal.timeout(3500) }, 'Photon');
      const x = j.features?.[0]?.properties || {};
      return [x.name, x.street && (x.street + (x.housenumber ? ' ' + x.housenumber : '')), x.city, x.country].filter(Boolean).join(', ');
    } catch { photonDownUntil = Date.now() + 5 * 60000; return ''; }
  };
  const s1 = await photon(); if (s1) return s1;
  if (hasKey() && !searchBlocked()) {
    try {
      const j = await getJSON(`${TT}/search/2/reverseGeocode/${ll(p)}.json?key=${S.tomtomKey}&language=de-DE`, {}, 'TomTom Suche');
      return j.addresses?.[0]?.address?.freeformAddress || ll(p);
    } catch (e) { if (/: 403 .*credit/i.test(e.message)) blockSearch(); }
  }
  return ll(p);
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
    maxAlternatives: String(o.alternatives ?? 0), instructionsType: 'text', language: S.navLang === 'de' ? 'de-DE' : 'en-GB',
    sectionType: 'traffic', routeRepresentation: 'polyline', computeTravelTimeFor: 'all',
    vehicleEngineType: 'electric',
    constantSpeedConsumptionInkWhPerHundredkm: speedCurve(o.tempC, o.factor || 1),
    vehicleWeight: String(Math.round(veh.weight)),
    accelerationEfficiency: String(veh.eff), decelerationEfficiency: String(veh.recup),
    uphillEfficiency: String(veh.eff), downhillEfficiency: String(veh.recup),
    auxiliaryPowerInkW: String(+(veh.base + veh.heat * Math.max(0, 20 - (o.tempC ?? 15))).toFixed(2)),
  });
  p.append('sectionType', 'speedLimit');
  p.append('sectionType', 'lanes');
  p.append('sectionType', 'country');   // Länder entlang der Route (für Vignetten-Hinweise)
  if (o.maxSpeed) p.set('vehicleMaxSpeed', String(o.maxSpeed));
  if (o.avoidTolls) p.append('avoid', 'tollRoads');
  if (o.avoidMotorways) p.append('avoid', 'motorways');
  if (o.avoidFerries) p.append('avoid', 'ferries');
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
      instructions: (r.guidance?.instructions || []).filter(i => !/^WAYPOINT_/.test(i.maneuver || '')).map(i => ({ off: i.routeOffsetInMeters, tsec: i.travelTimeInSeconds, msg: i.message, man: i.maneuver, street: i.street, road: (i.roadNumbers || []).join(' '), lat: i.point.latitude, lon: i.point.longitude, exit: i.exitNumber, sign: i.signpostText, rbExit: i.roundaboutExitNumber, angle: i.turnAngleInDecimalDegrees, junction: i.junctionType, side: i.drivingSide })),
      lanes: (r.sections || []).filter(s => s.sectionType === 'LANES' && s.lanes?.length).map(s => ({ from: s.startPointIndex, to: s.endPointIndex, lanes: s.lanes.map(l => ({ dirs: l.directions || [], follow: l.follow || null })) })),
      limits: (r.sections || []).filter(s => s.sectionType === 'SPEED_LIMIT' && s.maxSpeedLimitInKmh).map(s => ({ from: s.startPointIndex, to: s.endPointIndex, kmh: s.maxSpeedLimitInKmh })),
      countries: (r.sections || []).filter(s => s.sectionType === 'COUNTRY' && s.countryCode).map(s => s.countryCode),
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
// Zwischenspeicher (10 min) für Suchabfragen: gleiche Abschnitte bei Alternativrouten und Neuplanung kosten nichts
const memo = new Map();
export async function cachedJSON(url, opts, name) {
  const key = url + '|' + (opts?.body || '');
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 600000) return hit.p;
  const p = getJSON(url, opts, name);
  memo.set(key, { t: Date.now(), p });
  p.catch(() => memo.delete(key));
  if (memo.size > 300) memo.delete(memo.keys().next().value);
  return p;
}
// TomTom-Suche: höchstens 5 Abfragen je Sekunde (Grenze des kostenlosen Schlüssels), dafür alles parallel statt nacheinander
const starts = [];
async function slot() {
  for (;;) {
    const now = Date.now(); while (starts.length && now - starts[0] > 1000) starts.shift();
    if (starts.length < 5) { starts.push(now); return; }
    await sleep(1000 - (now - starts[0]) + 5);
  }
}
// Ist das TomTom-Kontingent für die Suche aufgebraucht (403 „not enough credits“), 30 Minuten keine Suche mehr versuchen
let blockedUntil = 0;
export const searchBlocked = () => Date.now() < blockedUntil;
export const canSearchTomTom = () => hasKey() && Date.now() >= blockedUntil;
function blockSearch() { blockedUntil = Date.now() + 30 * 60000; }
async function getJSONRetry(url, opts, name) {
  if (searchBlocked() && url.includes('/search/')) throw new Error(name + ': TomTom-Kontingent für die Suche aufgebraucht');
  const key = url + '|' + (opts?.body || '');
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < 600000) return hit.p;
  await slot();
  try { return await cachedJSON(url, opts, name); }
  catch (e) {
    if (/: 403 .*credit/i.test(e.message)) blockedUntil = Date.now() + 30 * 60000;
    if (/^\S+ \S*: 429|: 429/.test(e.message)) { await sleep(1200); await slot(); return cachedJSON(url, opts, name); }
    throw e;
  }
}
const kwOK = (c, minKW) => !minKW || c.maxKW >= minKW || c.maxKW === 0;
export async function chargersAlong(points, o = {}) {
  if (!hasKey()) return chargersOverpass(points, o);
  const body = JSON.stringify({ route: { points: thin(points, 300).map(q => ({ lat: +q.lat.toFixed(5), lon: +q.lon.toFixed(5) })) } });
  const detour = String(Math.min(3600, Math.max(300, Math.round((o.maxDetourKm || 10) * 90))));
  // Wichtig (am echten TomTom getestet): mit categorySet liefert searchAlongRoute 0 Treffer.
  // Deshalb Suchtext ohne Kategorie, Leistung über minPowerKW, Kategorie 7309 danach in der App prüfen.
  // Zwei Durchgänge: zuerst nur starke Lader (Wunsch-Mindestleistung), dann ab 50 kW als Reserve.
  const passes = [...new Set([o.highKW || o.minKW || 150, o.minKW || 50])];
  const out = new Map(); let lastErr = null;
  for (const kw of passes) {
    const p = new URLSearchParams({ key: S.tomtomKey, maxDetourTime: detour, limit: '20', spreadingMode: 'plan', minPowerKW: String(kw) });
    try {
      searchStats.calls++;
      const j = await getJSONRetry(`${TT}/search/2/searchAlongRoute/${encodeURIComponent('charging station')}.json?${p}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 'TomTom Ladesuche');
      (j.results || []).map(normPOI).filter(Boolean).forEach(c => out.set(c.id, c));
    } catch (e) { lastErr = e; searchLog.push(e.message); }
    await sleep(120);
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
  {
    const r = await Promise.allSettled(samples.map(c => chargersNear(c, radius, o.minKW || 50)));   // Takt regelt slot()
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
  const cats = (r.poi?.categorySet || []).map(c => c.id);
  if (cats.length && !cats.includes(7309)) return null;   // nur Ladestationen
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
    const j = await cachedJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(3)}&longitude=${p.lon.toFixed(3)}&current=temperature_2m,precipitation,wind_speed_10m`, {}, 'Open-Meteo');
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
// Richtung von a nach b in Grad (0 = Nord, 90 = Ost)
export function bearing(a, b) {
  const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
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
  for (const kw of [150, 50]) {
    await test(`Streckensuche ab ${kw} kW`, async () => {
      const r = await chargersAlong(pts, { highKW: kw, minKW: kw, maxDetourKm: 5 });
      return `${r.length} Treffer: ` + r.slice(0, 8).map(c => `${c.name} (${Math.round(c.maxKW)} kW)`).join(', ');
    });
  }
  await test('Umkreissuche Pitești 10 km', async () => {
    const r = await chargersNear(A, 10000, 0);
    return `${r.length} Treffer, davon ≥150 kW: ${r.filter(c => c.maxKW >= 150).length} · ` + r.filter(c => c.maxKW >= 100).slice(0, 6).map(c => `${c.name} (${Math.round(c.maxKW)} kW)`).join(', ');
  });
  return lines;
}

// ---------- Open Charge Map (zweite Quelle, kostenloser Schlüssel) ----------
function encodePolyline(pts) {
  let out = '', pLat = 0, pLon = 0;
  const enc = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const p of pts) { const la = Math.round(p.lat * 1e5), lo = Math.round(p.lon * 1e5); out += enc(la - pLat) + enc(lo - pLon); pLat = la; pLon = lo; }
  return out;
}
export const hasOCM = () => !!S.ocmKey;
function normOCM(x) {
  const a = x.AddressInfo || {}, cons = x.Connections || [];
  let kw = Math.max(0, ...cons.map(c => c.PowerKW || 0));
  const m = String(a.Title || '').match(/(\d{2,3})\s*kW/i); if (m && +m[1] > kw) kw = +m[1];
  const op = x.OperatorInfo?.Title && !/unknown|business owner/i.test(x.OperatorInfo.Title) ? x.OperatorInfo.Title : '';
  if (x.StatusType && x.StatusType.IsOperational === false) return null;
  return {
    id: 'ocm' + x.ID, name: a.Title || op || 'Ladestation', brands: [op].filter(Boolean),
    address: [a.AddressLine1, a.Town].filter(Boolean).join(', '), lat: a.Latitude, lon: a.Longitude,
    maxKW: kw, dc: cons.some(c => c.CurrentTypeID === 30) || kw > 43,
    connectors: cons.map(c => ({ type: c.ConnectionType?.Title || '', kw: c.PowerKW, current: c.CurrentTypeID === 30 ? 'DC' : 'AC', n: c.Quantity || 1 })),
    ocmPrice: parseCost(x.UsageCost),
    detourSec: null, detourM: null, availId: null, src: 'OCM', sampled: true, ocmUrl: 'https://openchargemap.org/site/poi/details/' + x.ID,
  };
}
// Preistext von Open Charge Map in Zahl + Währung umwandeln, z. B. „1.65RON/kWh“, „0,59 €/kWh“, „2,55 lei/kWh“
export function parseCost(t) {
  if (!t) return null;
  const s = String(t).replace(/\s+/g, ' ');
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(RON|LEI|lei|EUR|€|eur)\s*(?:\/|per)?\s*kWh/i) || s.match(/(RON|LEI|EUR|€)\s*(\d+(?:[.,]\d+)?)\s*(?:\/|per)?\s*kWh/i);
  if (!m) return null;
  const num = parseFloat((/\d/.test(m[1]) ? m[1] : m[2]).replace(',', '.'));
  const curRaw = (/\d/.test(m[1]) ? m[2] : m[1]).toUpperCase();
  const cur = curRaw === 'LEI' || curRaw === 'RON' ? 'RON' : 'EUR';
  if (!(num > 0 && num < (cur === 'RON' ? 10 : 2))) return null;
  return { price: num, cur, text: s.slice(0, 80) };
}
export async function chargersOCM(points, o = {}) {
  if (!hasOCM()) return [];
  const p = new URLSearchParams({ output: 'json', key: S.ocmKey, polyline: encodePolyline(thin(points, 180)), distance: String(Math.max(2, o.maxDetourKm || 5)), distanceunit: 'KM', maxresults: '500', verbose: 'false', compact: 'false' });
  if (o.minKW) p.set('minpowerkw', String(o.minKW));
  searchStats.calls++;
  const j = await cachedJSON('https://api.openchargemap.io/v3/poi/?' + p, {}, 'Open Charge Map');
  const r = (Array.isArray(j) ? j : []).map(normOCM).filter(c => c && c.lat != null && (!o.minKW || c.maxKW >= o.minKW || c.maxKW === 0));
  searchStats.ocm = (searchStats.ocm || 0) + r.length;
  return r;
}
export async function chargersNearOCM(c, radiusM = 25000, minKW = 50) {
  if (!hasOCM()) return [];
  const p = new URLSearchParams({ output: 'json', key: S.ocmKey, latitude: c.lat, longitude: c.lon, distance: String(radiusM / 1000), distanceunit: 'KM', maxresults: '200', verbose: 'false', compact: 'false' });
  if (minKW) p.set('minpowerkw', String(minKW));
  const j = await cachedJSON('https://api.openchargemap.io/v3/poi/?' + p, {}, 'Open Charge Map');
  return (Array.isArray(j) ? j : []).map(normOCM).filter(Boolean);
}
// Doppelte Stationen aus zwei Quellen zusammenführen: TomTom gewinnt (hat Belegung)
export function mergeSources(primary, extra) {
  const out = [...primary];
  for (const e of extra) {
    const dup = out.find(c => dist(c, e) < 150 && (!c.maxKW || !e.maxKW || Math.abs(c.maxKW - e.maxKW) <= 60 || c.name.toLowerCase().split(' ')[0] === e.name.toLowerCase().split(' ')[0]));
    if (dup) { if (!dup.ocmUrl) dup.ocmUrl = e.ocmUrl; if (!dup.official && e.official) dup.official = e.official; if (!dup.ampUid && e.ampUid) { dup.ampUid = e.ampUid; dup.ampPrice = e.ampPrice; dup.ampCountry = e.ampCountry; if (!dup.avail?.known) dup.avail = e.avail; } if (!dup.ocmPrice && e.ocmPrice) dup.ocmPrice = e.ocmPrice; if (!dup.maxKW && e.maxKW) dup.maxKW = e.maxKW; continue; }
    out.push(e);
  }
  return out;
}
export async function testOCM(k) {
  const r = await fetch(`https://api.openchargemap.io/v3/poi/?output=json&key=${encodeURIComponent(k)}&latitude=44.43&longitude=26.05&distance=3&distanceunit=KM&maxresults=5&verbose=false`);
  if (!r.ok) return { ok: false, msg: 'HTTP ' + r.status };
  const j = await r.json(); return { ok: Array.isArray(j), msg: Array.isArray(j) ? `${j.length} Stationen um Cotroceni` : 'unerwartete Antwort' };
}

// ---------- Land am Standort (für länderabhängige Funktionen) ----------
export async function countryAt(p) {
  try {
    if (hasKey()) {
      const j = await getJSON(`${TT}/search/2/reverseGeocode/${ll(p)}.json?key=${S.tomtomKey}`, {}, 'TomTom Suche');
      return (j.addresses?.[0]?.address?.countryCode || '').toUpperCase() || null;
    }
    const j = await getJSON(`https://photon.komoot.io/reverse?lat=${p.lat}&lon=${p.lon}`, {}, 'Photon');
    return (j.features?.[0]?.properties?.countrycode || '').toUpperCase() || null;
  } catch { return null; }
}
// ---------- Feste Blitzer aus OpenStreetMap (nur wo erlaubt genutzt) ----------
export async function speedCameras(points) {
  const line = thin(points, 200).map(p => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join(',');
  const q = `[out:json][timeout:30];node["highway"="speed_camera"](around:120,${line});out 2000;`;
  const j = await getJSON('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q) }, 'Overpass');
  return (j.elements || []).map(e => ({ id: e.id, lat: e.lat, lon: e.lon, max: parseInt(e.tags?.maxspeed) || null }));
}
