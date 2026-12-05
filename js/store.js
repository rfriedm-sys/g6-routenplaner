// Einstellungen und Daten – alles bleibt im Browser (localStorage)
const KEY = 'g6rp.v1';

export const PROVIDERS = [
  // id, Anzeigename, Suchmuster (Marke/Name), Farbe, Favorit, ct/kWh, Blockier ct/min, ab Minute
  { id: 'ihunt',     name: 'iHunt',            match: ['ihunt'],                         color: '#e8711c', fav: true,  ct: 0,  block: 0, from: 0 },
  { id: 'rompetrol', name: 'Rompetrol e-Charge', match: ['rompetrol', 'e-charge'],       color: '#d62a2a', fav: true,  ct: 0,  block: 0, from: 0 },
  { id: 'renovatio', name: 'Renovatio E-Charge', match: ['renovatio'],                   color: '#2a9d4b', fav: true,  ct: 0,  block: 0, from: 0 },
  { id: 'ppc',       name: 'PPC Blue',         match: ['ppc blue', 'ppc '],                   color: '#1f6fd6', fav: true,  ct: 0,  block: 0, from: 0 },
  { id: 'eon',       name: 'E.ON',             match: ['e.on', 'eon drive', 'e-on'],      color: '#e2001a', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'mol',       name: 'MOL Plugee',       match: ['mol plugee', 'plugee', 'mol '],  color: '#00843d', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'ionity',    name: 'IONITY',           match: ['ionity'],                        color: '#5b2d90', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'tesla',     name: 'Tesla Supercharger', match: ['tesla'],                       color: '#cc0000', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'enbw',      name: 'EnBW',             match: ['enbw'],                          color: '#1f5fb8', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'electra',   name: 'Electra',          match: ['electra'],                       color: '#7a3fd1', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'kaufland',  name: 'Kaufland',         match: ['kaufland'],                      color: '#e10915', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'lidl',      name: 'Lidl',             match: ['lidl'],                          color: '#0050aa', fav: false, ct: 0,  block: 0, from: 0 },
  { id: 'other',     name: 'Andere',           match: [],                                color: '#8a9099', fav: false, ct: 69, block: 0, from: 0 },
];

export const DEFAULTS = {
  tomtomKey: '',
  theme: 'dark',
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
    // Ladekurve (SoC % → kW), Schätzung Facelift 5C – lernt später aus echten Ladevorgängen
    curve: [[0, 280], [10, 420], [30, 440], [45, 380], [55, 320], [65, 250], [75, 190], [80, 160], [90, 80], [100, 25]],
  },
  useFactor: true,
  plan: {
    destSoc: 10, reserve: 10, maxSpeed: 130, routeType: 'fastest', avoidTolls: false,
    minKW: 150, prefKW: 250, maxDetourKm: 10, minFree: 1, chargeTo: 80, onlyFavs: false,
  },
  providers: Object.fromEntries(PROVIDERS.map(p => [p.id, { on: true, fav: p.fav, ct: p.ct, block: p.block, from: p.from }])),
  homeCt: 30, lossPct: 6,
  favorites: [],   // {name, lat, lon}
  recent: [],
  trips: [],       // {start,end,km,kWh,avgSpeed,temp,modelKWh,note}
  charges: [],     // {start,end,socFrom,socTo,kWh,lat,lon,provider,cost}
  obd: { autoConnect: true, deviceName: '' },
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

const listeners = new Set();
export const S = state;
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('Speichern fehlgeschlagen', e); }
  listeners.forEach(f => f(state));
}
export function onChange(f) { listeners.add(f); }

export function providerOf(name = '', brands = []) {
  const hay = (brands.join(' ') + ' ' + name).toLowerCase();
  for (const p of PROVIDERS) if (p.match.some(m => hay.includes(m))) return p;
  return PROVIDERS.find(p => p.id === 'other');
}
export function tariffOf(pid) { return state.providers[pid] || state.providers.other; }

// Persönlicher Faktor: echter Verbrauch / Modell, gewichtet nach Strecke
export function personalFactor() {
  const t = state.trips.filter(x => x.modelKWh > 0.5 && x.kWh > 0.3 && x.km > 3);
  if (!t.length) return 1;
  const km = t.reduce((a, x) => a + x.km, 0);
  const f = t.reduce((a, x) => a + (x.kWh / x.modelKWh) * x.km, 0) / km;
  return Math.min(1.6, Math.max(0.7, f));
}
