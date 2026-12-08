// Karten für „Unterwegs“: Leaflet (flach, Norden oben) oder MapLibre (drehbar, geneigt, TomTom-Vektorkarte)
import { S } from './store.js';
import * as TT from './tomtom.js';

const arrowSVG = `<svg viewBox="0 0 34 34" width="38" height="38"><path d="M17 2 L30 31 L17 24 L4 31 Z" fill="#4c8dff" stroke="#fff" stroke-width="2.5"/></svg>`;

// ---------- Leaflet (bisherige Karte) ----------
export class LeafletNavMap {
  constructor(id) {
    this.kind = 'leaflet';
    this.map = L.map(id, { zoomControl: true }).setView([45.9, 24.9], 7);
    this.refresh();
    this.layer = L.layerGroup().addTo(this.map);
    this.me = L.marker([45.9, 24.9], { icon: this.meIcon(0), zIndexOffset: 2000 });
  }
  meIcon(h) { return L.divIcon({ className: '', iconSize: [38, 38], iconAnchor: [19, 19], html: `<div style="transform:rotate(${h || 0}deg)">${arrowSVG}</div>` }); }
  setTheme(day) { if (this.day === day) return; this.day = day; this.refresh(); }
  refresh() {
    if (this.base) this.map.removeLayer(this.base); if (this.traf) this.map.removeLayer(this.traf);
    this.base = L.tileLayer(TT.tileUrl(!this.day), { maxZoom: 19, attribution: TT.hasKey() ? '© TomTom' : '© OSM' }).addTo(this.map);
    const tr = TT.trafficTileUrl(); this.traf = tr ? L.tileLayer(tr, { maxZoom: 19, opacity: .8 }).addTo(this.map) : null;
  }
  resize() { this.map.invalidateSize(); }
  onDrag(cb) { this.map.on('dragstart', cb); }
  clear() { this.layer.clearLayers(); this.done = null; }
  drawRoute(points) {
    const ll = points.map(p => [p.lat, p.lon]); this.ll = ll;
    L.polyline(ll, { color: '#1b3a66', weight: 11, opacity: .9 }).addTo(this.layer);
    L.polyline(ll, { color: '#4c8dff', weight: 7 }).addTo(this.layer);
    this.done = L.polyline([], { color: '#8a94a3', weight: 7 }).addTo(this.layer); this.doneIdx = -1;
  }
  // gefahrenes Stück grau über die Route legen (gedrosselt, Leaflet zeichnet Linien teuer)
  setProgress(idx) {
    if (!this.done || !this.ll || idx === this.doneIdx || Date.now() - (this.doneT || 0) < 4000) return;
    this.doneIdx = idx; this.doneT = Date.now(); this.done.setLatLngs(this.ll.slice(0, idx + 1));
  }
  addMarker(lat, lon, html, size = 30, popup) {
    const m = L.marker([lat, lon], { icon: L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }) }).addTo(this.layer);
    if (popup) m.bindPopup(popup);
  }
  setMe(lat, lon, heading) { this.me.setLatLng([lat, lon]); if (heading != null) this.me.setIcon(this.meIcon(heading)); if (!this.me._map) this.me.addTo(this.layer); }
  follow(o) {
    const zoom = o.active ? (o.speed > 100 ? 14 : o.speed > 60 ? 15 : 16) : Math.max(this.map.getZoom(), 15);
    this.map.setView([o.lat, o.lon], zoom, { animate: true });
  }
  overview(points) { this.map.fitBounds(points.map(p => [p.lat, p.lon]), { padding: [30, 30] }); }
}

// ---------- MapLibre (drehbar) ----------
let mlLoading = null;
export function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  if (mlLoading) return mlLoading;
  mlLoading = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/maplibre/maplibre-gl.css'; document.head.appendChild(css);
    const s = document.createElement('script'); s.src = 'vendor/maplibre/maplibre-gl.js'; s.onload = res; s.onerror = e => { mlLoading = null; s.remove(); rej(e); }; document.head.appendChild(s);
  });
  return mlLoading;
}
export class GLNavMap {
  constructor(id) {
    this.kind = 'gl'; this.ready = false; this.queue = []; this.markers = []; this.bearing = 0;
    const key = S.tomtomKey;
    this.map = new maplibregl.Map({
      container: id, center: [24.9, 45.9], zoom: 6, pitch: 0, bearing: 0, maxPitch: 60,
      style: GLNavMap.styleUrl(false),
      attributionControl: { customAttribution: '© TomTom' },
      transformRequest: url => (/api\.tomtom\.com/.test(url) && !/[?&]key=/.test(url)) ? { url: url + (url.includes('?') ? '&' : '?') + 'key=' + key } : { url },
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
    // nach jedem Stilwechsel (Tag/Nacht) die eigenen Ebenen neu anlegen
    this.map.on('style.load', () => this.addOwn());
    // Rückfallebene: falls ein Stilwechsel ohne „style.load“ endet, Ebenen trotzdem wieder anlegen
    this.map.on('styledata', () => { if (this.map.isStyleLoaded() && !this.map.getSource('route')) this.addOwn(); });
    const el = document.createElement('div'); el.innerHTML = arrowSVG;
    this.me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
  }
  addOwn() {
    if (!this.map.getSource('route')) {
      // lineMetrics: Verlauf entlang der Linie → gefahrenes Stück grau, offenes blau, ohne die Geometrie neu zu schicken
      this.map.addSource('route', { type: 'geojson', lineMetrics: true, data: this.routeData || { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1b3a66', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 6, 16, 18] } });
      this.map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-gradient': this.gradient(this.prog || 0), 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 12] } });
    }
    this.ready = true; this.queue.splice(0).forEach(f => f());
  }
  gradient(f) {
    const done = '#8a94a3', todo = '#4c8dff';
    if (!(f > 0.0005)) return ['interpolate', ['linear'], ['line-progress'], 0, todo, 1, todo];
    if (f >= 0.9995) return ['interpolate', ['linear'], ['line-progress'], 0, done, 1, done];
    return ['interpolate', ['linear'], ['line-progress'], 0, done, f, done, Math.min(1, f + 0.0002), todo, 1, todo];
  }
  // frac = Anteil der Strecke (nach Länge), der schon gefahren ist
  setProgress(idx, frac) {
    if (Math.abs((this.prog || 0) - frac) < 0.0003) return;
    this.prog = frac;
    this.whenReady(() => { if (this.map.getLayer('route-line')) this.map.setPaintProperty('route-line', 'line-gradient', this.gradient(frac)); });
  }
  static styleUrl(day) { return `https://api.tomtom.com/style/1/style/22.2.1-*?key=${S.tomtomKey}&map=${day ? 'basic_main' : 'basic_night'}&traffic_flow=flow_relative0`; }
  setTheme(day) {
    if (this.day === day || this.day === undefined && !day) { this.day = day; return; }
    this.day = day; this.ready = false;
    // diff:false → Stil wird ganz neu geladen und „style.load“ kommt sicher (beim Abgleich-Modus fehlte danach die Route)
    this.map.setStyle(GLNavMap.styleUrl(day), { diff: false });
  }
  whenReady(f) { this.ready ? f() : this.queue.push(f); }
  refresh() {}
  resize() { this.map.resize(); }
  onDrag(cb) { this.map.on('dragstart', cb); ['rotatestart', 'zoomstart', 'pitchstart'].forEach(ev => this.map.on(ev, e => { if (e.originalEvent) cb(); })); }
  clear() { this.markers.forEach(m => m.remove()); this.markers = []; this.routeData = { type: 'FeatureCollection', features: [] }; this.whenReady(() => this.map.getSource('route')?.setData(this.routeData)); }
  drawRoute(points) {
    const coords = points.map(p => [p.lon, p.lat]);
    this.routeData = { type: 'Feature', geometry: { type: 'LineString', coordinates: coords } };
    if (this.routePts !== points) { this.routePts = points; this.prog = 0; this.whenReady(() => this.map.getLayer('route-line') && this.map.setPaintProperty('route-line', 'line-gradient', this.gradient(0))); }
    this.whenReady(() => this.map.getSource('route')?.setData(this.routeData));
  }
  addMarker(lat, lon, html, size = 30, popup) {
    const el = document.createElement('div'); el.innerHTML = html; el.style.width = el.style.height = size + 'px';
    const m = new maplibregl.Marker({ element: el }).setLngLat([lon, lat]);
    if (popup) m.setPopup(new maplibregl.Popup({ offset: 16 }).setHTML(popup));
    m.addTo(this.map); this.markers.push(m);
  }
  setMe(lat, lon, heading) {
    this.me.setLngLat([lon, lat]); if (heading != null) this.me.setRotation(heading);
    if (!this.me._map) this.me.addTo(this.map);
  }
  follow(o) {
    const h = this.map.getContainer().clientHeight;
    const zoom = o.active ? ((o.speed ?? 50) > 100 ? 14.2 : (o.speed ?? 50) > 60 ? 15 : 16) : Math.max(this.map.getZoom(), 15);
    if (o.mode === 'heading' && o.heading != null) {
      // weich drehen: kürzeste Richtung, kleine Schritte
      let d = ((o.heading - this.bearing + 540) % 360) - 180;
      if (!this.turned) { this.bearing = o.heading; this.turned = true; }
      else if ((o.speed == null || o.speed >= 5) && Math.abs(d) > 2) this.bearing = (this.bearing + d * 0.8 + 360) % 360;   // kleine Zitterer ignorieren
      this.map.easeTo({ center: [o.lon, o.lat], zoom, bearing: this.bearing, pitch: 50, padding: { top: Math.round(h * 0.38), bottom: 0, left: 0, right: 0 }, duration: 900, easing: t => t });
    } else {
      this.bearing = 0; this.turned = false;
      // Position etwas unter die Mitte, damit der Anweisungskasten oben nichts verdeckt
      this.map.easeTo({ center: [o.lon, o.lat], zoom, bearing: 0, pitch: 0, padding: { top: o.active ? Math.round(h * 0.15) : 0, bottom: 0, left: 0, right: 0 }, duration: 700 });
    }
  }
  overview(points) {
    const b = new maplibregl.LngLatBounds(); points.forEach(p => b.extend([p.lon, p.lat]));
    this.bearing = 0;
    this.map.fitBounds(b, { padding: 40, bearing: 0, pitch: 0, duration: 800 });
  }
}
