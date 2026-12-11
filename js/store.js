// Einstellungen und Daten – alles bleibt im Browser (localStorage)
const KEY = 'g6rp.v1';

export const PROVIDERS = [
  // id, Anzeigename, Suchmuster (Marke/Name), Farbe, Favorit, Preis je kWh, Währung, Blockiergebühr je Minute, ab Minute
  { id: 'ihunt',     name: 'iHunt',            match: ['ihunt'],                         color: '#e8711c', fav: true,  price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'rompetrol', name: 'Rompetrol e-Charge', match: ['rompetrol'],       color: '#d62a2a', fav: true,  price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'renovatio', name: 'Renovatio E-Charge', match: ['renovatio'],                   color: '#2a9d4b', fav: true,  price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'ppc',       name: 'PPC Blue',         match: ['ppc blue', 'ppc '],                   color: '#1f6fd6', fav: true,  price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'eldrive',   name: 'Eldrive',          match: ['eldrive', 'el drive'],           color: '#00a3e0', fav: false, price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'omv',       name: 'OMV / Petrom',     match: ['petrom', 'omv'],                 color: '#1a6bb5', fav: false, price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'eon',       name: 'E.ON',             match: ['e.on', 'eon drive', 'e-on'],      color: '#e2001a', fav: false, price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'mol',       name: 'MOL Plugee',       match: ['mol plugee', 'plugee', 'mol '],  color: '#00843d', fav: false, price: 0, cur: 'RON', block: 0, from: 0 },
  { id: 'ionity',    name: 'IONITY',           match: ['ionity'],                        color: '#5b2d90', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'tesla',     name: 'Tesla Supercharger', match: ['tesla'],                       color: '#cc0000', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'enbw',      name: 'EnBW',             match: ['enbw'],                          color: '#1f5fb8', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'electra',   name: 'Electra',          match: ['electra'],                       color: '#7a3fd1', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'kaufland',  name: 'Kaufland',         match: ['kaufland'],                      color: '#e10915', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'lidl',      name: 'Lidl',             match: ['lidl'],                          color: '#0050aa', fav: false, price: 0, cur: 'EUR', block: 0, from: 0 },
  { id: 'other',     name: 'Andere',           match: [],                                color: '#8a9099', fav: false, price: 0.69, cur: 'EUR', block: 0, from: 0 },
];

export const DEFAULTS = {
  tomtomKey: '',
  ocmKey: '',
  uiLang: 'de',          // Sprache der Oberfläche: 'de' oder 'en'
  theme: 'auto',         // Tag/Nacht: auto (Sonnenstand), day, night
  navLang: 'en',
  voice: { mode: 'cloud', speaker: 'thalia' },   // natürliche Stimme über den eigenen Server          // Sprache der Ansagen und Abbiegehinweise: 'en' oder 'de'
  navMap: 'gl',        // 'gl' = drehbare Karte (Standard), 'leaflet' = flache Ausweichkarte
  navView: 'heading',
  vehicle: {
    name: 'XPENG G6 AWD Performance (2025)',
    capacity: 78,        // nutzbare kWh (Schätzung, 80,8 kWh brutto)
    weight: 2350,        // kg inkl. Insassen
    cwA: 0.65,           // m²
    roll: 0.009,
    eff: 0.88,
    recup: 0.65,
    base: 0.4,           // kW Grundlast
    heat: 0.06,          // kW je °C unter 20 °C (Wärmepumpe)
    maxKW: 450,
    acMaxKW: 11,         // Onboard-Lader AC
    // Ladekurve (SoC % → kW), Schätzung Facelift 5C – lernt später aus echten Ladevorgängen
    curve: [[0, 280], [10, 420], [30, 440], [45, 380], [55, 320], [65, 250], [75, 190], [80, 160], [90, 80], [100, 25]],
  },
  useFactor: true,
  plan: {
    destSoc: 10, reserve: 10, maxSpeed: 130, routeType: 'fastest', avoidTolls: false, avoidMotorways: false, avoidFerries: false,
    minKW: 200, prefKW: 400, maxDetourKm: 2, minFree: 1, chargeTo: 80, onlyFavs: false,
  },
  providers: Object.fromEntries(PROVIDERS.map(p => [p.id, { on: true, fav: p.fav, price: p.price, cur: p.cur, block: p.block, from: p.from }])),
  homePrice: 0.30, homeCur: 'EUR', lossPct: 6,
  currency: 'EUR',            // Anzeigewährung
  fx: { RON: 4.97, t: 0 },     // 1 EUR = x RON
  favorites: [],   // {name, lat, lon}
  recent: [],
  trips: [],       // {start,end,km,kWh,avgSpeed,temp,modelKWh,note}
  charges: [],     // {id,mt,start,end,socFrom,socTo,kWh (im Akku),meter (laut Säule),lat,lon,provider,cost}
  diag: {},        // OBD-Verbindungsprotokoll je Gerät (zur Fehlersuche)
  deleted: {},     // Löschmerker {id: Zeit} – damit Gelöschtes beim Abgleich nicht zurückkommt
  obd: { autoConnect: true, deviceName: '' },
  warn: { speed: true, speedTol: 5, radar: false, radarCountries: ['RO', 'BG'], preheat: true },
  customProviders: [],
  sync: { id: '', on: false, t: 0 },
  access: { code: '', name: '', admin: false },   // persönlicher Zugangscode für den eigenen Server
  ampAuto: true,   // Anbieter-Tarife täglich aus Ampwhere übernehmen
  ampAt: 0,   // Abgleich zwischen Geräten (verschlüsselt über eigenen Server)
  serverUrl: '',                        // leer = automatisch aus data/worker.json
  stationPrices: {},    // eigene Preise je Station: key 'lat,lon' → {name, provider, price, cur, ac, night:{price,from,to}, note, updated}   // eigene Anbieter: {id, name, match:[], color}
};

function merge(def, val) {
  if (Array.isArray(def)) return Array.isArray(val) ? val : def;
  if (def && typeof def === 'object') {
    const out = {};
    for (const k of Object.keys(def)) out[k] = merge(def[k], val?.[k]);
    if (val && typeof val === 'object') for (const k of Object.keys(val)) if (!(k in out)) out[k] = val[k];
    return out;
  }
  return val === undefined ? def : val;
}

let state;
try { state = merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); }
catch { state = structuredClone(DEFAULTS); }

// Umstellung von ct/kWh (v0.1) auf Preis + Währung
for (const t of Object.values(state.providers)) {
  if (t.ct != null) { if (t.ct && !t.price) { t.price = t.ct / 100; t.cur = 'EUR'; t.block = (t.block || 0) / 100; } delete t.ct; }
}
if (state.homeCt != null) { state.homePrice = state.homeCt / 100; delete state.homeCt; }
// Darstellung: frühere Werte dark/light → automatisch nach Sonnenstand (v0.13)
if (!['auto', 'day', 'night'].includes(state.theme)) state.theme = 'auto';

// Daten aus Übertragungs-Links und Abgleich bereinigen: nur erwartete Typen, keine Fremd-Markup-Reste
// (Namen werden zwar beim Anzeigen maskiert, Kennungen/Farben/Zahlen landen aber in Attributen)
export function sanitizeState(s = state) {
  const num = v => (Number.isFinite(+v) ? +v : 0), str = (v, n = 80) => String(v ?? '').slice(0, n);
  const hhmm = v => (/^\d{1,2}:\d{2}$/.test(v) ? v : undefined);
  s.customProviders = (Array.isArray(s.customProviders) ? s.customProviders : []).filter(p => p && /^[a-z0-9_]{1,40}$/i.test(p.id)).map(p => ({
    id: p.id, name: str(p.name, 40), custom: true, color: /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : '#b07cd8',
    match: (Array.isArray(p.match) ? p.match : []).map(w => str(w, 40).toLowerCase()).filter(Boolean),
  }));
  if (!s.providers || typeof s.providers !== 'object') s.providers = {};
  for (const [id, t] of Object.entries(s.providers)) {
    if (!/^[a-z0-9_]{1,40}$/i.test(id) || !t || typeof t !== 'object') { delete s.providers[id]; continue; }
    for (const k of ['price', 'ac', 'block', 'from', 'credit', 'perSession', 'perHour']) if (t[k] != null && t[k] !== '') t[k] = num(t[k]);
    if (!CURRENCIES.includes(t.cur)) t.cur = 'RON';
    if (t.night) t.night = { price: t.night.price === '' || t.night.price == null ? '' : num(t.night.price), from: hhmm(t.night.from) || '22:00', to: hhmm(t.night.to) || '07:00' };
    if (t.extra) t.extra = (Array.isArray(t.extra) ? t.extra : []).map(w => str(w, 40));
  }
  // Fahrzeug: Zahlen bleiben Zahlen, Listen (z. B. Ladekurve) bleiben Listen; Kaputtes → Standardwert
  if (s.vehicle && typeof s.vehicle === 'object') for (const k of Object.keys(s.vehicle)) {
    const d = DEFAULTS.vehicle[k], v = s.vehicle[k];
    if (Array.isArray(d)) { if (!Array.isArray(v) || !v.length) s.vehicle[k] = structuredClone(d); }
    else if (typeof d === 'string' || k === 'name') s.vehicle[k] = str(v, 60);
    else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) s.vehicle[k] = +v;
    else if (typeof v === 'number' && !Number.isFinite(v)) s.vehicle[k] = d ?? 0;
  }
  if (s.vehicle) for (const [k, d] of Object.entries(DEFAULTS.vehicle)) if (Array.isArray(d) && !Array.isArray(s.vehicle[k])) s.vehicle[k] = structuredClone(d);
  if (!s.stationPrices || typeof s.stationPrices !== 'object') s.stationPrices = {};
  for (const [k, v] of Object.entries(s.stationPrices)) {
    if (!/^-?\d{1,3}\.\d{4},-?\d{1,3}\.\d{4}$/.test(k) || !v || typeof v !== 'object') { delete s.stationPrices[k]; continue; }
    v.price = num(v.price); v.ac = num(v.ac); if (!CURRENCIES.includes(v.cur)) v.cur = 'RON';
    v.name = str(v.name, 160); if (v.note != null) v.note = str(v.note, 200); if (v.provider != null && !/^[a-z0-9_]{1,40}$/i.test(v.provider)) delete v.provider;
    v.night = v.night ? { price: num(v.night.price), from: hhmm(v.night.from) || '22:00', to: hhmm(v.night.to) || '07:00' } : null;
  }
  s.favorites = (Array.isArray(s.favorites) ? s.favorites : []).filter(f => f && Number.isFinite(+f.lat) && Number.isFinite(+f.lon))
    .map(f => ({ ...f, lat: +f.lat, lon: +f.lon, name: str(f.name, 120), addr: f.addr == null ? f.addr : str(f.addr, 200) }));
  for (const k of ['homePrice', 'lossPct']) if (s[k] != null) s[k] = num(s[k]);
  // nur plausible Daten (Jahr 2000–2099) – beim Tippen entstehen sonst Werte wie 0002-12-08
  const dt = v => (/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v) ? v : undefined);
  const yearOn = f => { const d = new Date(f + 'T12:00'); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); };
  if (s.vignettes && typeof s.vignettes === 'object') {
    for (const [k, v] of Object.entries(s.vignettes)) {
      const o = typeof v === 'string' ? { until: v } : v || {};
      // kaputtes Ablaufdatum, aber Kaufdatum ok → Eintrag behalten (12 Monate), statt ihn zu verlieren
      const until = dt(o.until) || (dt(o.from) ? yearOn(o.from) : undefined);
      if (!/^[A-Z]{3}$/.test(k) || !until) { delete s.vignettes[k]; continue; }
      s.vignettes[k] = { until, ...(dt(o.from) ? { from: o.from } : {}), ...(o.perm ? { perm: true } : {}), ...(/^(\d+[dm]|year)$/.test(o.dur || '') && dt(o.until) ? { dur: o.dur } : {}) };
    }
  } else s.vignettes = {};
  return s;
}


export const CURRENCIES = ['EUR', 'RON'];
try { sanitizeState(); } catch (e) { console.warn('sanitize', e); }
// v0.17.5: OBD-Einstellung ist gerätebezogen; der Abgleich hatte „automatisch verbinden“ vom Mac ins Auto übernommen
try { if (!localStorage.getItem('g6rp.m175') && state.obd) { state.obd.autoConnect = true; localStorage.setItem('g6rp.m175', '1'); localStorage.setItem(KEY, JSON.stringify(state)); } } catch {}
// v0.17.1: neue Voreinstellungen einmalig übernehmen (Lader ab 200/400 kW, 2 km Umweg, schnellste Route ohne Einschränkungen)
try {
  if (!localStorage.getItem('g6rp.m171')) {
    Object.assign(state.plan, { minKW: 200, prefKW: 400, maxDetourKm: 2, routeType: 'fastest', avoidTolls: false, avoidMotorways: false, avoidFerries: false });
    localStorage.setItem('g6rp.m171', '1');
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  }
} catch {}
export function toEUR(x, cur) { return cur === 'RON' ? x / (state.fx.RON || 4.97) : x; }
export function toDisplay(x, cur) { const e = toEUR(x, cur); return state.currency === 'RON' ? e * (state.fx.RON || 4.97) : e; }
export function money(x, cur = state.currency) {
  return (x ?? 0).toLocaleString('de-DE', { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// Wechselkurs EZB (frankfurter.app), höchstens zweimal am Tag
// Wechselkurs EUR → RON: BNR-Tageskurs (4 Nachkommastellen) über den eigenen Server, sonst EZB (frankfurter.app).
// Alle 3 Stunden prüfen – die BNR veröffentlicht werktags gegen 13 Uhr den Kurs des Tages.
export async function refreshFx(force = false) {
  if (!force && Date.now() - (state.fx.t || 0) < 3 * 3600000) return state.fx;
  try {
    const { serverFetch, hasAccess } = await import('./server.js');
    if (hasAccess()) {
      const r = await serverFetch('/fx');
      const j = r.ok ? await r.json() : null;
      if (j?.EUR_RON > 1) { state.fx = { RON: Math.round(j.EUR_RON * 1e4) / 1e4, t: Date.now(), date: j.date, src: 'BNR' }; save(); return state.fx; }
    }
  } catch {}
  try {
    const j = await (await fetch('https://api.frankfurter.dev/v1/latest?base=EUR&symbols=RON')).json();
    if (j.rates?.RON) { state.fx = { RON: Math.round(j.rates.RON * 1e4) / 1e4, t: Date.now(), date: j.date, src: 'EZB' }; save(); }
  } catch {}
  return state.fx;
}

const listeners = new Set();
export const S = state;
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
  listeners.forEach(f => f(state));
}
export function onChange(f) { listeners.add(f); }

export function providerOf(name = '', brands = []) {
  const hay = (brands.join(' ') + ' ' + name).toLowerCase();
  // eigene Anbieter zuerst – so lassen sich Stationen gezielt zuordnen (z. B. „Supernova“ → Eldrive)
  for (const p of allProviders()) if ([...p.match, ...providerWords(p.id)].some(m => m && hay.includes(m))) return p;
  return PROVIDERS.find(p => p.id === 'other');
}
export function allProviders() {
  const other = PROVIDERS.find(p => p.id === 'other');
  return [...state.customProviders, ...PROVIDERS.filter(p => p.id !== 'other'), other];
}
export function addProvider(name, words, color = '#b07cd8') {
  const id = 'c_' + Date.now().toString(36);
  state.customProviders.push({ id, name, match: words.map(w => w.trim().toLowerCase()).filter(Boolean), color, custom: true });
  state.providers[id] = { on: true, fav: false, price: 0, cur: 'RON', block: 0, from: 0 };
  save(); return id;
}
// Zusätzliche Suchbegriffe für einen vorhandenen Anbieter (z. B. „supernova“ für Eldrive)
export function providerWords(pid) { return state.providers[pid]?.extra || []; }
// ---------- Preise: Station > Open Charge Map > Anbieter (AC/DC, Tag/Nacht) ----------
export const stationKey = c => `${(+c.lat).toFixed(4)},${(+c.lon).toFixed(4)}`;
function inWindow(t, from, to) {
  if (!from || !to) return false;
  const d = new Date(t), m = d.getHours() * 60 + d.getMinutes();
  const [fh, fm] = from.split(':').map(Number), [th, tm] = to.split(':').map(Number);
  const a = fh * 60 + (fm || 0), b = th * 60 + (tm || 0);
  return a <= b ? (m >= a && m < b) : (m >= a || m < b);   // über Mitternacht
}
export function isAC(c) { return c && !c.dc && (c.maxKW || 0) <= 43; }
export function priceFor(c, at = Date.now()) {
  const ac = isAC(c);
  const own = state.stationPrices[stationKey(c)];
  const pick = (t, src) => {
    if (t.night?.price && inWindow(at, t.night.from, t.night.to)) return { price: +t.night.price, cur: t.cur || 'EUR', src: src + ' · Nacht' };
    if (ac && t.ac) return { price: +t.ac, cur: t.cur || 'EUR', src: src + ' · AC' };
    return { price: +t.price || 0, cur: t.cur || 'EUR', src };
  };
  if (own && own.price) return pick(own, 'eigener Stationspreis');
  // Live-Preis der Station aus Ampwhere (Preis am Ladepunkt, z. B. RON/kWh)
  const ap = c?.ampPrice && (ac ? (c.ampPrice.ac || c.ampPrice.dc) : (c.ampPrice.dc || c.ampPrice.ac));
  if (ap?.price) return { price: ap.price, cur: ap.cur, src: 'Ampwhere' + (ac && c.ampPrice.ac ? ' · AC' : ''), text: ap.perHour ? `+ ${ap.perHour} ${ap.cur}/h` : '', perSession: 0, perHour: ap.perHour || 0 };
  // Offizieller Ad-hoc-Preis der Station (AFIR-Meldung des Betreibers, inkl. MwSt.)
  const o = c?.official;
  if (o && (o.dc || o.ac)) {
    const pr = ac ? (o.ac || o.dc) : (o.dc || o.ac);
    const extra = [o.perSession ? `+ ${o.perSession.toFixed(2)} € je Ladevorgang` : '', o.perHour ? `+ ${o.perHour.toFixed(2)} €/h` : ''].filter(Boolean).join(' ');
    return { price: pr, cur: 'EUR', src: o.src + (ac && o.ac ? ' · AC' : ''), text: extra, perSession: o.perSession || 0, perHour: o.perHour || 0 };
  }
  // Dein Anbieter-Tarif hat Vorrang vor Community-Preisen; Open Charge Map füllt Lücken (z. B. „Andere“)
  const pid = c?.prov?.id || 'other', t = state.providers[pid] || state.providers.other;
  const name = (allProviders().find(p => p.id === pid)?.name || 'Andere') + '-Tarif';
  if (pid !== 'other' && t.price > 0) return pick(t, name);
  if (c?.ocmPrice?.price) return { price: c.ocmPrice.price, cur: c.ocmPrice.cur, src: 'Open Charge Map', text: c.ocmPrice.text };
  return pick(t, name);
}
export function tariffOf(pid) { return state.providers[pid] || state.providers.other; }

// Persönlicher Faktor: echter Verbrauch / Modell, gewichtet nach Strecke
export function personalFactor() {
  // ergänzte Fahrten haben kein echtes Tempo/Wetter; Kurzfahrten (< 10 km) verzerren stark (Heizen, Akku vorwärmen)
  const t = state.trips.filter(x => !x.gap && !x.incomplete && x.modelKWh > 0.5 && x.kWh > 0.3 && x.km >= 10);
  if (!t.length) return 1;
  const km = t.reduce((a, x) => a + x.km, 0);
  const f = t.reduce((a, x) => a + (x.kWh / x.modelKWh) * x.km, 0) / km;
  // erst mit genug Strecke voll gewichten: bis 500 km wird zum Modell (1,0) hin gemittelt. Ältere Fahrten (Modell nur aus
  // dem Ø-Tempo gerechnet, bis v0.18) zählen dabei nur ein Drittel – ihr Modellwert ist bei gemischtem Tempo zu niedrig.
  const kmInt = t.filter(x => x.mInt).reduce((a, x) => a + x.km, 0);
  const w = Math.min(1, kmInt / 500 + (km - kmInt) / 1500);
  return Math.min(1.5, Math.max(0.75, 1 + (f - 1) * w));
}
