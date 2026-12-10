// Netz zuerst (immer beim Server nachfragen, ob es eine neue Version gibt), sonst Cache – damit die App auch bei Funkloch startet
const C = 'g6rp-v0.18.3';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/util.js', 'js/store.js', 'js/obd.js', 'js/tomtom.js', 'js/planner.js', 'js/nav.js', 'js/stats.js', 'js/maneuver.js', 'js/navmap.js', 'js/official.js', 'js/transfer.js', 'js/ampwhere.js', 'js/sync.js', 'js/backup.js', 'js/logbook.js', 'js/net.js', 'js/controls.js', 'js/server.js', 'js/voice.js', 'js/i18n.js', 'js/theme.js', 'js/parking.js', 'js/amenities.js', 'js/tolls.js', 'vendor/fonts/inter-latin-wght-normal.woff2', 'vendor/fonts/inter-latin-ext-wght-normal.woff2', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/maplibre/maplibre-gl.js', 'vendor/maplibre/maplibre-gl.css'];
// Bibliotheken (vendor/) liegen in einem eigenen Speicher, der App-Updates überdauert – sonst lädt jedes Update ~1 MB neu
const VC = 'g6rp-vendor-1', isVendor = p => p.includes('vendor/');
self.addEventListener('install', e => { e.waitUntil(Promise.all([
  caches.open(C).then(c => c.addAll(SHELL.filter(p => !isVendor(p)))),
  caches.open(VC).then(async c => { for (const p of SHELL.filter(isVendor)) if (!(await c.match(p))) await c.add(p); }),
]).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C && x !== VC).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Bibliotheken und Schriften ändern sich nie: direkt aus dem Speicher (bei einer neuen Bibliotheks-Fassung VC hochzählen!)
  if (isVendor(u.pathname)) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(VC).then(c => c.put(e.request, cp)); } return r; })));
    return;
  }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
});
