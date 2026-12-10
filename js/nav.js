// Unterwegs: Abbiegehinweise, Live-Akku vom OBD, laufende Neuplanung der Ladestopps
import { S, save, priceFor } from './store.js';
import * as TT from './tomtom.js';
import { planFull } from './planner.js';
import { obd } from './obd.js';
import { net } from './net.js';
import { $, $$, esc, fmtTime, fmtDur, fmtNum, toast, gmaps } from './util.js';
import { lastCar, addVia, showView, plan as planAgain } from './app.js';
import { maneuverSVG, lanesHTML, roadShield } from './maneuver.js';
import { speakNatural, prefetch } from './voice.js';
import { LeafletNavMap, GLNavMap, loadMapLibre } from './navmap.js';
import { isDay, setThemePos } from './theme.js';
const L = (de, en) => (S.navLang === 'de' ? de : en);   // Sprache der Ansagen
const U = (de, en) => (S.uiLang === 'en' ? en : de);    // Sprache der Bildschirmtexte
export function clearResume() { try { localStorage.removeItem('g6rp.resume'); localStorage.removeItem('g6rp.resumePlan'); } catch {} }
// Laufende Route lokal sichern, damit die Navigation nach einem Neuladen ohne Internet weiterläuft
const packRt = rt => { const pk = []; for (const p of rt.points) pk.push(Math.round(p.lat * 1e5), Math.round(p.lon * 1e5)); return { ...rt, points: undefined, pk }; };
const unpackRt = rt => { const pts = []; for (let i = 0; i + 1 < rt.pk.length; i += 2) pts.push({ lat: rt.pk[i] / 1e5, lon: rt.pk[i + 1] / 1e5 }); const o = { ...rt, points: pts }; delete o.pk; return o; };
export function loadResumePlan() {
  try {
    const r = JSON.parse(localStorage.getItem('g6rp.resumePlan') || 'null');
    if (!r || Date.now() - r.t > 20 * 60000 || !r.plan?.rt?.pk) return null;
    r.plan.rt = unpackRt(r.plan.rt); return r;
  } catch { return null; }
}
export function readResume() { try { const r = JSON.parse(localStorage.getItem('g6rp.resume') || 'null'); return r && Date.now() - r.t < 20 * 60000 ? r : null; } catch { return null; } }
export { sunUp } from './theme.js';

export class Nav {
  constructor(app) {
    this.app = app; this.active = false; this.sound = true; this.follow = true; this.spoken = new Set();
    this.nearMode = 'here';
    $('#btnSound').onclick = () => { this.sound = !this.sound; $('#btnSound').textContent = this.sound ? '🔊' : '🔇'; };
    // Ansicht umschalten: Fahrtrichtung → Norden → Gesamt
    $('#btnViewCycle').onclick = () => {
      const cur = this.follow ? (S.navView || 'heading') : 'overview';
      const nx = { heading: 'north', north: 'overview', overview: 'heading' }[cur];
      clearTimeout(this.resumeT); this.pausedView = null; $('#btnRecenter').classList.add('hidden');
      this.setView(nx); this.updateViewBtn();
    };
    $('#btnNearJump').onclick = () => $('#nearSection').scrollIntoView({ behavior: 'smooth' });
    // Größe an Bildschirm und Adressleiste anpassen (Vollbild, 2/3, 1/3)
    const fit = () => this.fitStage();
    addEventListener('resize', fit); window.visualViewport?.addEventListener('resize', fit);
    if (window.ResizeObserver) new ResizeObserver(fit).observe(document.body);
    $('#btnRepeat').onclick = () => { const n = this.nextInstr(); if (n) this.say(this.instrText(n.i, n.d)); };
    $('#btnReplan').onclick = () => this.replanFromHere(U('Neu geplant', 'Re-planned'));
    $('#btnNavEnd').onclick = () => this.stop();
    const setView = v => {
      if (v !== 'overview') { S.navView = v; save(); this.follow = true; } else this.follow = false;
      $$('[data-view-mode]').forEach(b => b.classList.toggle('on', b.dataset.viewMode === v));
      if (v === 'overview') { if (this.route && this.map) this.map.overview(this.route.points); } else this.center();
      this.updateViewBtn?.();
    };
    this.setView = setView;
    $$('[data-view-mode]').forEach(b => b.onclick = () => { clearTimeout(this.resumeT); this.pausedView = null; $('#btnRecenter').classList.add('hidden'); setView(b.dataset.viewMode); });
    $('#btnRecenter').onclick = () => this.recenter();
    $$('[data-view-mode]').forEach(b => b.classList.toggle('on', b.dataset.viewMode === (S.navView || 'heading')));
    $('#nearAC').onchange = () => this.loadNear();
    $$('[data-near]').forEach(b => b.onclick = () => { this.nearMode = b.dataset.near; $$('[data-near]').forEach(x => x.classList.toggle('on', x === b)); this.loadNear(); });
    obd.addEventListener('data', () => this.renderTiles());
    // Status OBD / Internet – sichtbar, ohne zu raten (Alter der Werte, getrennt, kein Netz)
    setInterval(() => this.renderStat(), 2000);
    $('#socPill').onclick = () => { if (!obd.connected && obd.supported) obd.connect(true); };
    setInterval(() => { $('#navClock').textContent = fmtTime(Date.now()); }, 5000);
  }
  async ensureMap() {
    if (this.map) return;
    if (this.mapLoading) return this.mapLoading;
    this.mapLoading = (async () => {
      let m = null;
      if (S.navMap === 'gl' && TT.hasKey()) {
        try { await loadMapLibre(); m = new GLNavMap('navMap'); } catch (e) { console.warn('MapLibre nicht verfügbar', e); }
      }
      this.map = m || new LeafletNavMap('navMap');
      this.applyTheme(); setInterval(() => this.applyTheme(), 10 * 60000);
      // Karte von Hand verschoben/gezoomt: Mitführen pausieren, nach 10 s ohne Berührung automatisch zurück
      this.map.onDrag(() => {
        if (this.follow) this.pausedView = S.navView || 'heading';
        this.follow = false; $$('[data-view-mode]').forEach(b => b.classList.remove('on'));
        $('#btnRecenter').classList.remove('hidden');
        clearTimeout(this.resumeT);
        if (this.pausedView) this.resumeT = setTimeout(() => this.recenter(), 10000);
      });
      if (this.route) this.drawRoute();
    })();
    return this.mapLoading;
  }
  refreshTiles() { this.map?.refresh(); }
  async show() {
    window.scrollTo(0, 0); this.fitStage();
    await this.ensureMap();
    setTimeout(() => this.map.resize(), 60); setTimeout(() => { this.map.resize(); if (this.follow) this.center(); }, 400);
    if (!this.resizeHooked) { this.resizeHooked = true; addEventListener('resize', () => this.map?.resize()); }
    this.watchGps();
    $('#navClock').textContent = fmtTime(Date.now());
    this.render();
    if (!this.nearLoaded) { this.nearLoaded = true; this.loadNear(); }
  }
  watchGps() {
    if (this.watch != null || !navigator.geolocation) return;
    this.watch = navigator.geolocation.watchPosition(p => this.onPos(p), e => { $('#navGps').textContent = U('GPS fehlt', 'no GPS'); console.warn('GPS', e.message); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  }
  say(t, maxWait) {
    if (!this.sound) return;
    speakNatural(t, () => this.sayBrowser(t), maxWait);
  }
  sayBrowser(t) {
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(t); u.lang = S.navLang === 'de' ? 'de-DE' : 'en-GB'; u.rate = 1.0;
    const v = speechSynthesis.getVoices().find(x => x.lang?.replace('_', '-').startsWith(u.lang.slice(0, 2)) && /en-GB|de-DE/.test(x.lang.replace('_', '-'))) || speechSynthesis.getVoices().find(x => x.lang?.startsWith(u.lang.slice(0, 2))); if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  // ---------- Route übernehmen ----------
  async start() {
    const a = this.app, p = a.plans[a.sel]; if (!p) return toast('Erst eine Route berechnen.');
    await this.ensureMap();
    this.plan = p; this.startSoc = a.startSoc; this.startedAt = Date.now();
    this.dest = a.dest; this.vias = a.vias.filter(Boolean);
    this.setRoute(p.rt2 || p.rt, p.stops);
    this.active = true; this.offCount = 0; this.spoken.clear(); this.snapAll = true;   // erste Position auf der ganzen Route suchen (Fortsetzen mitten auf der Strecke)
    this.lastSocCheck = { soc: obd.freshSoc ?? a.startSoc, off: 0, t: Date.now() }; this.lastReplanT = 0; this.offerAt = null; this.declined = new Set();
    clearInterval(this.t1); clearInterval(this.t2); clearInterval(this.t3);
    this.t1 = setInterval(() => this.liveCheck(), 60000);
    this.t2 = setInterval(() => this.availCheck(), 180000);
    this.t3 = setInterval(() => this.trafficCheck(), 300000);
    setTimeout(() => this.availCheck(), 5000);
    clearInterval(this.t4); this.t4 = setInterval(() => this.updateCountry(), 180000);
    this.updateCountry(); this.loadCams();   // Karte ist schon in setRoute gezeichnet
    this.arrivedDest = false; this.parkTried = false; this.parkList = null; this.saveResume();
    clearTimeout(this.socT); this.socT = setTimeout(() => this.askSoc(), 90000);
    this.say(p.stops.length ? L(`Navigation gestartet. Erster Ladestopp: ${p.stops[0].c.name}.`, `Navigation started. First charging stop: ${p.stops[0].c.name}.`) : L('Navigation gestartet.', 'Navigation started.'));
    this.render(); this.center();
    // Vignetten-Erinnerung: Länder der Route, für die noch nichts als gültig eingetragen ist
    import('./tolls.js').then(T => {
      const miss = T.tollNotes(this.route.countries || []).filter(n => (n.kind === 'vignette' || n.kind === 'exempt') && !n.ok);
      if (miss.length) this.banner(U(`Vignette prüfen: <b>${miss.map(n => n.nameT).join(', ')}</b>${miss.some(n => n.kind === 'exempt') ? ' (Tschechien: Befreiung anmelden)' : ''} – Kauf-Links im Fahrplan unter „Planen“.`, `Check vignette: <b>${miss.map(n => n.nameT).join(', ')}</b>${miss.some(n => n.kind === 'exempt') ? ' (Czechia: register exemption)' : ''} – purchase links in the schedule under “Plan”.`), [['OK', () => {}]]);
    }).catch(() => {});
  }
  stop() {
    clearResume(); clearTimeout(this.socT);
    this.active = false; clearInterval(this.t1); clearInterval(this.t2); clearInterval(this.t3); clearInterval(this.t4);
    this.map?.clear(); $('#instr').classList.add('hidden'); $('#navBanner').classList.add('hidden');
    this.say(L('Navigation beendet.', 'Navigation ended.')); this.render(); showView('plan');
  }
  setRoute(rt, stops) {
    this.route = rt;
    const pts = rt.points, d = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) d[i] = d[i - 1] + TT.dist(pts[i - 1], pts[i]);
    // Messpunkte hängen am alten Streckenmeter – auf die neue Route (beginnt bei 0) umrechnen
    const shift = this.offM || 0;
    if (this.lastSocCheck && shift) this.lastSocCheck = { ...this.lastSocCheck, off: this.lastSocCheck.off - shift };
    if (this.manualSoc && shift) this.manualSoc = { ...this.manualSoc, off: this.manualSoc.off - shift };
    this.cumd = d; this.offIdx = 0; this.offM = 0;
    this.stops = stops.map(s => ({ ...s, routeOff: d[this.nearest(s.c, 0, pts.length - 1)] }));
    // Energie entlang der Route für Live-Prognose
    const total = rt.kWh || stops.reduce((a, s) => a, 0) || (rt.km * 0.2);
    this.kWhPerM = total / Math.max(1, d[d.length - 1]);
    this.instr = (rt.instructions || []).slice().sort((a, b) => a.off - b.off);
    this.projectCams();
    this.drawRoute();
  }
  // Raster über die Routenpunkte (~1 km Zellen): „nächster Punkt der ganzen Route“ sucht nur in der Umgebung
  // statt über alle (oft 30 000+) Punkte – sonst kostet das Zeichnen von Ladern/Blitzern im Auto-Browser Sekunden
  buildGrid() {
    const g = new Map(), pts = this.route.points;
    for (let i = 0; i < pts.length; i++) { const k = Math.floor(pts[i].lat * 100) * 100000 + Math.floor(pts[i].lon * 100); const a = g.get(k); if (a) a.push(i); else g.set(k, [i]); }
    this.grid = g; this.gridFor = this.route; this.offCache = new Map();
  }
  nearestAll(p) {
    if (this.gridFor !== this.route) this.buildGrid();
    const pts = this.route.points, cosL = Math.cos(p.lat * Math.PI / 180), la = Math.floor(p.lat * 100), lo = Math.floor(p.lon * 100);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= 15; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const a = this.grid.get((la + dy) * 100000 + lo + dx); if (!a) continue;
        for (const i of a) { const ey = pts[i].lat - p.lat, ex = (pts[i].lon - p.lon) * cosL, q = ex * ex + ey * ey; if (q < bd) { bd = q; best = i; } }
      }
      // erst aufhören, wenn der nächste Ring sicher weiter weg ist als der beste Treffer (Zelle 0,01°, in Ost-West um cos(Breite) schmaler)
      if (best >= 0 && r * 0.01 * Math.min(1, cosL) > Math.sqrt(bd)) return best;
    }
    return best >= 0 ? best : this.nearestScan(p, 0, pts.length - 1);
  }
  // Routen-Position (Meter ab Start) eines Orts – je Route gemerkt
  offOf(p) {
    if (this.gridFor !== this.route) this.buildGrid();
    const k = p.id ?? `${p.lat},${p.lon}`; let v = this.offCache.get(k);
    if (v === undefined) { v = this.cumd[this.nearestAll(p)]; this.offCache.set(k, v); }
    return v;
  }
  nearest(p, from, to) {
    if (from <= 0 && to >= this.route.points.length - 1) return this.nearestAll(p);
    return this.nearestScan(p, from, to);
  }
  nearestScan(p, from, to) {
    let best = from, bd = Infinity; const cosL = Math.cos(p.lat * Math.PI / 180), pts = this.route.points;
    for (let i = Math.max(0, from); i <= Math.min(pts.length - 1, to); i++) {
      const dy = pts[i].lat - p.lat, dx = (pts[i].lon - p.lon) * cosL, q = dx * dx + dy * dy;
      if (q < bd) { bd = q; best = i; }
    }
    return best;
  }
  drawRoute() {
    if (!this.map || !this.route) return;
    this.map.clear();
    this.map.drawRoute(this.route.points);
    this.stops.forEach((s, i) => this.map.addMarker(s.c.lat, s.c.lon, `<div class="pin" style="background:${s.c.prov.color}">${i + 1}</div>`, 30, `<b>${esc(s.c.name)}</b><br>${Math.round(s.c.maxKW)} kW`));
    if (this.radarAllowed()) (this.cams || []).filter(c => c.on).forEach(c => this.map.addMarker(c.lat, c.lon, '<div class="pin" style="background:#c33;width:24px;height:24px;font-size:12px">📷</div>', 24));
    if (this.dest) this.map.addMarker(this.dest.lat, this.dest.lon, '<div class="pin" style="background:#222">🏁</div>', 30);
    this.drawChargers(); this.drawRange(); this.drawParking();
    if (this.gps) this.map.setMe(this.gps.lat, this.gps.lon, this.heading);
  }
  // Parkplätze ums Ziel (sobald geladen: auf Wunsch oder automatisch 3 km vor dem Ziel)
  drawParking() {
    for (const x of (this.parkList || []).slice(0, 25)) {
      this.map.addMarker(x.lat, x.lon, `<div class="ppin ${x.type}">P</div>`, 1, `<b>${esc(x.name)}</b><br>${x.fee === true ? (S.uiLang === 'en' ? 'paid' : 'kostenpflichtig') : x.fee === false ? (S.uiLang === 'en' ? 'free' : 'kostenlos') : ''}${x.capacity ? ' · ' + x.capacity + (S.uiLang === 'en' ? ' spaces' : ' Plätze') : ''} · ${x.walkMin} min ${S.uiLang === 'en' ? 'walk' : 'zu Fuß'}`);
    }
  }
  // Schnelllader entlang der nächsten 80 km mit freien Punkten und Ampelfarbe
  drawChargers() {
    const cs = (this.plan?.chargers || []).filter(c => c.maxKW >= Math.min(S.plan.minKW, 100) && !this.stops.some(s => s.c.id === c.id));
    const ahead = cs.map(c => ({ c, off: this.offOf(c) }))
      .filter(x => x.off > this.offM - 500 && x.off < this.offM + 80000).sort((a, b) => a.off - b.off).slice(0, 25);
    for (const { c } of ahead) {
      const a = c.avail, cls = !a?.known ? 'unk' : a.oos >= a.total ? 'bad' : a.avail === 0 ? 'busy' : 'ok';
      const txt = a?.known ? `${a.avail}/${a.total}` : `${Math.round(c.maxKW)}`;
      this.map.addMarker(c.lat, c.lon, `<div class="cpin ${cls}"><i></i>${txt}</div>`, 1, `<b>${esc(c.name)}</b><br>${Math.round(c.maxKW)} kW${a?.known ? ` · ${a.avail} von ${a.total} frei` : ''}`);
    }
  }
  // Reichweite auf der Route: gelb, wo der Akku unter die Reserve fällt, rot bei 0 % (mit Laden an den geplanten Stopps)
  drawRange() {
    const marks = this.rangeMarks(); this.rangeShown = marks.map(m => m.lvl).join();
    for (const m of marks) {
      const p = this.route.points[m.i];
      this.map.addMarker(p.lat, p.lon, `<div class="rpin ${m.lvl === 0 ? 'zero' : 'warn'}">${m.lvl} %</div>`, 1, m.lvl === 0 ? 'Akku leer (Prognose)' : `Akku unter ${m.lvl} % (Prognose)`);
    }
  }
  rangeMarks() {
    if (!this.cumd) return [];
    const cap = S.vehicle.capacity, ratio = this.ratio || 1, end = this.cumd[this.cumd.length - 1];
    let soc = this.liveSoc() ?? this.socAt(this.offM) ?? this.startSoc;
    if (soc == null) return [];
    const reserve = S.plan.reserve || 10, stops = this.stops.filter(s => !s.arrived).map(s => s.routeOff).sort((a, b) => a - b);
    const out = []; let off = this.offM, si = 0;
    const want = [reserve, 0];
    for (let i = this.offIdx + 1; i < this.cumd.length && want.length; i++) {
      const d = this.cumd[i];
      soc -= (d - off) * this.kWhPerM * ratio / cap * 100; off = d;
      if (si < stops.length && d >= stops[si]) { soc = Math.max(soc, this.stops.find(s => s.routeOff === stops[si])?.target ?? soc); si++; }
      while (want.length && soc <= want[0] && d < end) out.push({ lvl: want.shift(), i });
    }
    return out;
  }
  applyTheme() {
    if (!this.map?.setTheme) return;
    setThemePos(this.gps || this.app.gps);
    this.map.setTheme(isDay());
  }
  // Fortsetzen nach Neuladen/Neustart (z. B. Auto aus und wieder an)
  saveResume() {
    try { localStorage.setItem('g6rp.resume', JSON.stringify({ t: Date.now(), dest: this.dest, vias: this.vias, soc: Math.round(this.liveSoc() ?? this.socAt(this.offM) ?? this.startSoc ?? 0) })); } catch {}
    // Route und offene Ladestopps (Ladeliste gekürzt) – nur neu schreiben, wenn sich die Route geändert hat, sonst nur den Zeitstempel
    try {
      if (this.savedRoute !== this.route || this.savedStops !== this.stops.length) {
        const plan = { ...this.plan, rt: packRt(this.route), rt2: undefined, stops: this.stops.map(x => ({ ...x, alts: (x.alts || []).slice(0, 4) })), chargers: (this.plan.chargers || []).slice(0, 400) };
        localStorage.setItem('g6rp.resumePlan', JSON.stringify({ t: Date.now(), dest: this.dest, vias: this.vias, startSoc: this.startSoc, lastOpt: this.app.lastOpt, plan }));
        this.savedRoute = this.route; this.savedStops = this.stops.length;
      } else {
        const r = JSON.parse(localStorage.getItem('g6rp.resumePlan') || 'null'); if (r) { r.t = Date.now(); localStorage.setItem('g6rp.resumePlan', JSON.stringify(r)); }
      }
    } catch { try { localStorage.removeItem('g6rp.resumePlan'); } catch {} }
  }
  // Kommt nach 90 s kein Ladestand vom Auto: einmal nachfragen
  askSoc() {
    if (!this.active || this.liveSoc() != null) return;
    let v = Math.round(this.socAt?.(this.offM) ?? this.startSoc ?? 50);
    const draw = () => this.banner(U(`Kein Ladestand vom Auto (OBD). Aktueller Akku: <b>${v} %</b>`, `No battery level from the car (OBD). Current battery: <b>${v} %</b>`), [[U('Übernehmen', 'Apply'), () => { this.manualSoc = { soc: v, off: this.offM, t: Date.now() }; this.startSoc = v; this.lastSocCheck = { soc: v, off: this.offM, t: Date.now() }; toast(U('Ladestand übernommen: ', 'Battery level applied: ') + v + ' %'); this.drawRoute(); }], ['−5', () => { v = Math.max(1, v - 5); draw(); }], ['−1', () => { v = Math.max(1, v - 1); draw(); }], ['+1', () => { v = Math.min(100, v + 1); draw(); }], ['+5', () => { v = Math.min(100, v + 5); draw(); }]]);
    draw();
  }

  // ---------- GPS ----------
  onPos(pos) {
    const c = pos.coords;
    this.gps = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, heading: c.heading, speed: c.speed != null ? c.speed * 3.6 : null, t: pos.timestamp };
    this.app.gps = this.gps;
    $('#navGps').textContent = `GPS ±${Math.round(c.accuracy)} m`;
    // Fahrtrichtung: GPS-Kurs, sonst aus den letzten Positionen
    if (c.heading != null && !isNaN(c.heading) && (this.gps.speed ?? 0) > 8) this.heading = c.heading;
    else if ((this.gps.speed ?? 10) > 8 && this.lastFix && TT.dist(this.lastFix, this.gps) > 25) {
      const toR = Math.PI / 180, y = Math.sin((this.gps.lon - this.lastFix.lon) * toR) * Math.cos(this.gps.lat * toR);
      const x = Math.cos(this.lastFix.lat * toR) * Math.sin(this.gps.lat * toR) - Math.sin(this.lastFix.lat * toR) * Math.cos(this.gps.lat * toR) * Math.cos((this.gps.lon - this.lastFix.lon) * toR);
      this.heading = (Math.atan2(y, x) / toR + 360) % 360;
    }
    if (!this.lastFix || TT.dist(this.lastFix, this.gps) > 15) this.lastFix = { lat: this.gps.lat, lon: this.gps.lon };
    let me = this.gps;
    if (this.active) {
      this.track();
      // Auf der Route: Position auf die Straße legen und die Fahrtrichtung aus der Route nehmen –
      // die ist ruhig und dreht genau an der Kreuzung (GPS-Kurs ist in Kurven verzögert und schräg)
      const s = this.snap();
      if (s && s.d < Math.max(25, (this.gps.acc || 10) * 0.8)) {
        this.offM = this.cumd[s.a] + s.t * (this.cumd[s.a + 1] - this.cumd[s.a]);
        this.heading = s.brg; me = { ...this.gps, lat: s.lat, lon: s.lon };
      }
    }
    this.gpsShown = me;
    this.map?.setMe(me.lat, me.lon, this.heading);
    if (this.follow) this.center();
    this.renderTiles(); this.renderInstr(); this.renderNext(); this.renderDest();
  }
  // Lot vom GPS-Punkt auf die Routenabschnitte um den aktuellen Punkt; Richtung des Abschnitts (Grad von Nord)
  snap() {
    const pts = this.route?.points, g = this.gps; if (!pts?.length || !g) return null;
    const kx = 111320 * Math.cos(g.lat * Math.PI / 180), ky = 110540; let best = null;
    for (let a = Math.max(0, this.offIdx - 2); a <= Math.min(pts.length - 2, this.offIdx + 2); a++) {
      const A = pts[a], B = pts[a + 1];
      const ax = (A.lon - g.lon) * kx, ay = (A.lat - g.lat) * ky, dx = (B.lon - A.lon) * kx, dy = (B.lat - A.lat) * ky, L2 = dx * dx + dy * dy;
      if (L2 < 1) continue;
      const tt = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)), px = ax + tt * dx, py = ay + tt * dy, d = Math.hypot(px, py);
      if (!best || d < best.d) best = { d, a, t: tt, lat: g.lat + py / ky, lon: g.lon + px / kx, brg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, rest: Math.sqrt(L2) * (1 - tt) };
    }
    // kurz vor dem Abschnittsende schon in die neue Richtung drehen (wie ein Navi)
    if (best && best.rest < 8 && best.a + 2 < pts.length) {
      const A = pts[best.a + 1], B = pts[best.a + 2], dx = (B.lon - A.lon) * kx, dy = (B.lat - A.lat) * ky;
      if (dx * dx + dy * dy > 4) best.brg = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    }
    return best;
  }
  fitStage() {
    const st = $('#navStage'); if (!st || !st.offsetParent) return;
    const top = st.getBoundingClientRect().top + window.scrollY;
    const h = Math.max(320, Math.round((window.visualViewport?.height || window.innerHeight) - top - 8));
    if (st._h !== h) { st._h = h; st.style.height = h + 'px'; }
    const w = st.clientWidth, cls = w >= 1100 ? 'w-l' : w >= 640 ? 'w-m' : 'w-s';
    if (st._cls !== cls) { st.classList.remove('w-l', 'w-m', 's-s', 'w-s'); st.classList.add(cls); st._cls = cls; this.renderInstr(); }
    clearTimeout(this._fitT); this._fitT = setTimeout(() => this.map?.resize(), 80);
  }
  updateViewBtn() {
    const cur = this.follow ? (S.navView || 'heading') : 'overview';
    $('#btnViewCycle').textContent = { heading: '⬆', north: 'N', overview: '⤢' }[cur];
  }
  recenter() {
    clearTimeout(this.resumeT); $('#btnRecenter').classList.add('hidden');
    const v = this.pausedView || S.navView || 'heading'; this.pausedView = null;
    this.setView(v);
  }
  center() {
    if (!this.map || !this.gps) return;
    const v = obd.connected && obd.data.speed != null ? obd.data.speed : (this.gps.speed ?? null);
    const g = this.gpsShown || this.gps;
    this.map.follow({ lat: g.lat, lon: g.lon, heading: this.heading, speed: v, mode: S.navView || 'heading', active: this.active });
  }
  track() {
    const pts = this.route.points;
    const i = this.snapAll ? this.nearestAll(this.gps) : this.nearest(this.gps, this.offIdx - 30, this.offIdx + 600);
    this.snapAll = false;
    // Abstand zur Straße (Lot auf den Abschnitt), nicht nur zum nächsten Stützpunkt – auf langen Geraden liegen die weit auseinander
    const keep = this.offIdx; this.offIdx = i; const sn = this.snap(); this.offIdx = keep;
    const dev = sn ? sn.d : TT.dist(this.gps, pts[i]);
    // Abweichung erst ab 60 m und 4 Messungen in Folge – Unterführungen/Brücken lassen GPS kurz springen
    if (dev < Math.max(60, 45 + (this.gps.acc || 0))) { this.offIdx = i; this.offM = this.cumd[i]; this.offCount = 0; this.map?.setProgress?.(i, this.offM / (this.cumd[this.cumd.length - 1] || 1)); }
    else if ((this.gps.acc || 99) < 40 && (this.gps.speed == null || this.gps.speed > 5)) {
      this.offCount++;
      if (this.offCount >= 4 && !this.rerouting && Date.now() - (this.rerouteFailT || 0) > 30000) this.reroute('Neue Route berechnet');
    }
    // Ladestopp erreicht?
    const next = this.stops[0];
    if (next && TT.dist(this.gps, next.c) < 150) {
      if (!next.arrived) { next.arrived = true; this.say(L(`Ladestopp erreicht: ${next.c.name}. Laden auf ${next.target} Prozent.`, `Charging stop reached: ${next.c.name}. Charge to ${next.target} percent.`)); }
    } else if (next?.arrived && TT.dist(this.gps, next.c) > 600) {
      this.stops.shift(); this.lastSocCheck = { soc: obd.freshSoc ?? next.target, off: this.offM, t: Date.now() }; if (obd.freshSoc == null) this.manualSoc = { soc: next.target, off: this.offM, t: Date.now() };
      this.say(this.stops[0] ? L(`Weiter zum nächsten Ladestopp: ${this.stops[0].c.name}.`, `Continue to the next charging stop: ${this.stops[0].c.name}.`) : L('Weiter zum Ziel.', 'Continue to your destination.'));
    }
    if (!this.arrivedDest && this.dest && this.cumd && this.cumd[this.cumd.length - 1] - this.offM < 60 && TT.dist(this.gps, this.dest) < 120) {
      this.arrivedDest = true; clearResume();
      this.say(L('Sie haben Ihr Ziel erreicht.', 'You have arrived at your destination.'));
    }
    // 3 km vor dem Ziel: Parkplätze ums Ziel holen und auf der Karte zeigen
    if (!this.parkTried && this.dest && this.cumd && this.cumd[this.cumd.length - 1] - this.offM < 3000 && !this.dest.parking) {
      this.parkTried = true;
      import('./parking.js').then(P => P.parkingNear(this.dest, 1000)).then(l => { this.parkList = l; if (this.active) this.drawRoute(); }).catch(() => {});
    }
    this.checkSpeed(); this.checkCams(); this.checkPreheat();
    // Ansagen
    const n = this.nextInstr();
    if (n) {
      const key = th => n.idx + '@' + th;
      let said = false;
      for (const th of [1000, 300, 60]) {
        // „Jetzt“ (60 m) bis kurz vor die Abbiegung erlauben – bei 100 km/h liegen GPS-Punkte ~28 m auseinander
        if (n.d <= th && n.d > (th === 60 ? 10 : th * 0.4) && !this.spoken.has(key(th))) {
          [1000, 300, 60].filter(x => x >= th).forEach(x => this.spoken.add(key(x)));
          const txt = this.annText(n, th); if (txt) this.say(txt, th <= 60 ? 1200 : 2500); said = true; break;
        }
      }
      // Dicht folgende Abbiegung, noch gar nicht angesagt (z. B. 100 m nach der vorigen): sofort kurz ansagen
      if (!said && n.d <= 120 && n.d > 15 && ![1000, 300, 60].some(th => this.spoken.has(key(th)))) {
        [1000, 300, 60].forEach(th => this.spoken.add(key(th)));
        const txt = this.annText(n, 60); if (txt) this.say(txt, 1200);
      }
    }
    if (n && this.prefIdx !== n.idx) {
      this.prefIdx = n.idx;
      const nn = this.instr[n.idx + 1] ? { idx: n.idx + 1, i: this.instr[n.idx + 1], after: this.instr[n.idx + 2] } : null;
      prefetch([n, nn].filter(Boolean).flatMap(x => [1000, 300, 60].map(th => this.annText(x, th))).filter(Boolean));
    }
  }
  nextInstr() {
    if (!this.instr?.length) return null;
    const idx = this.instr.findIndex(x => x.off > this.offM + 8);
    if (idx < 0) return null;
    return { idx, i: this.instr[idx], d: this.instr[idx].off - this.offM, after: this.instr[idx + 1] };
  }
  // Ansage mit „dann …“, wenn die nächste Abbiegung weniger als 250 m danach kommt (feste Texte → vorab ladbar)
  annText(n, th) {
    const base = this.instrText(n.i, th); if (!base) return base;
    const a = n.after; if (!a || a.off - n.i.off > 250) return base;
    const en = S.navLang !== 'de';
    if (/ARRIVE/.test(a.man || '')) return base + (en ? ', then you reach your destination' : ', dann erreichen Sie Ihr Ziel');
    const m = a.msg.replace(/\s+/g, ' ').trim();
    return base + (en ? ', then ' : ', dann ') + m.charAt(0).toLowerCase() + m.slice(1);
  }
  instrText(i, d) {
    const en = S.navLang !== 'de';
    const msg = i.msg.replace(/\s+/g, ' ').trim();
    if (/ARRIVE/.test(i.man || '')) {                 // Ziel: eigene Formulierung; die Ankunft selbst sagt die Ankunftserkennung an
      if (d <= 80) return '';
      const dd = d > 950 ? (en ? (d < 1500 ? 'one kilometre' : `${(d / 1000).toFixed(1).replace('.0', '')} kilometres`) : (d < 1500 ? 'einem Kilometer' : `${fmtNum(d / 1000, 1)} Kilometern`)) : (en ? `${Math.round(d / 50) * 50} metres` : `${Math.round(d / 50) * 50} Metern`);
      return en ? `In ${dd}, you will reach your destination` : `In ${dd} erreichen Sie Ihr Ziel`;
    }
    if (d <= 80) return msg;                         // direkt davor: nur die Anweisung, wie ein echtes Navi
    const m = d > 950 ? (en ? (d < 1500 ? 'In one kilometre' : `In ${(d / 1000).toFixed(1).replace('.0', '')} kilometres`) : (d < 1500 ? 'In einem Kilometer' : `In ${fmtNum(d / 1000, 1)} Kilometern`))
      : (en ? `In ${Math.round(d / 50) * 50} metres` : `In ${Math.round(d / 50) * 50} Metern`);
    return `${m}, ${msg.charAt(0).toLowerCase() + msg.slice(1)}`;
  }
  remainingSec(toOff) {
    // Restzeit über die Anweisungen (kumulierte Zeiten von TomTom) interpolieren
    const ins = this.instr.filter(x => x.tsec != null);
    const tAt = m => {
      if (!ins.length) return m / (this.route.km * 1000) * this.route.sec;
      let k = ins.findIndex(x => x.off >= m); if (k <= 0) return k < 0 ? ins[ins.length - 1].tsec : 0;
      const a = ins[k - 1], b = ins[k]; return a.tsec + (b.tsec - a.tsec) * (m - a.off) / ((b.off - a.off) || 1);
    };
    return Math.max(0, tAt(toOff) - tAt(this.offM));
  }

  // ---------- Prognose und Neuplanung ----------
  liveSoc() {
    if (obd.freshSoc != null) return obd.freshSoc;   // nur frische Werte – nie den Stand von vor dem Laden
    const m = this.manualSoc;   // von Hand eingegeben: mit dem Plan-Verbrauch fortschreiben
    return m ? Math.max(0, m.soc - (this.offM - m.off) * (this.kWhPerM || 0) / S.vehicle.capacity * 100) : null;
  }
  socAt(off) {
    const live = this.liveSoc(), cap = S.vehicle.capacity;
    if (live == null) return null;
    // tatsächlicher Verbrauch seit letzter Messung vs. Plan → Korrektur
    const lc = this.lastSocCheck; let ratio = 1;
    const plannedPct = (this.offM - lc.off) * this.kWhPerM / cap * 100, actualPct = lc.soc - live;
    if (this.offM - lc.off > 20000 && plannedPct > 2) ratio = Math.min(1.5, Math.max(0.7, actualPct / plannedPct));
    this.ratio = ratio;
    return live - (off - this.offM) * this.kWhPerM * ratio / cap * 100;
  }
  async liveCheck() {
    if (!this.active) return;
    this.saveResume();
    if (this.rangeMarks().map(m => m.lvl).join() !== this.rangeShown) this.drawRoute();
    if (this.replanning) return;
    const next = this.stops[0];
    const target = next ? next.routeOff : this.cumd[this.cumd.length - 1];
    const arr = this.socAt(target);
    if (arr == null) return;
    const need = next ? S.plan.reserve - 4 : S.plan.destSoc - 4;
    const quiet = Date.now() - (this.lastReplanT || 0) < 10 * 60000;   // höchstens alle 10 min neu rechnen
    if (arr < need && !quiet) {
      await this.autoReplan('more', arr);
    } else if (next && arr > S.plan.reserve + 25 && !quiet && arr >= (this.offerAt ?? -99) + 10) {
      // Vielleicht kann ein Stopp entfallen oder weiter hinten liegen – im Hintergrund prüfen, nur bei echter Änderung fragen
      this.offerAt = arr;
      await this.autoReplan('less', arr);
    }
  }
  // Neuplanung ab hier berechnen (ohne sie schon zu übernehmen)
  async computeReplan() {
    const soc = this.liveSoc() ?? Math.round(this.socAt(this.offM) ?? this.startSoc);
    const locs = [this.gps, ...this.vias, this.dest];
    const opt = { ...this.app.lastOpt, startSoc: soc, departTime: Date.now(), alternatives: 0, heading: (this.gps.speed ?? 0) >= 15 ? this.gps.heading : null, departAt: null };
    const [rt] = await TT.route(locs, opt);
    const p = await planFull(rt, locs, { ...opt, avoid: this.app.avoid });
    return { p, soc };
  }
  sameStops(a, b) { return a.length === b.length && a.every((s, i) => s.c.id === b[i].c.id || TT.dist(s.c, b[i].c) < 300); }
  applyReplan({ p, soc }, msg) {
    this.plan = p; this.lastSocCheck = { soc, off: 0, t: Date.now() };
    this.offM = 0; this.setRoute(p.rt2 || p.rt, p.stops);
    this.saveResume(); this.offCount = 0; this.spoken.clear();
    const first = p.stops[0], n = p.stops.length;
    this.banner(U(`${esc(msg)}: ${n} Ladestopp${n === 1 ? '' : 's'}${first ? `, nächster <b>${esc(first.c.name)}</b> (km ${Math.round(first.offKm)}, Ankunft ${Math.round(first.arriveSoc)} %)` : ''}. Ankunft am Ziel ${fmtTime(p.arrival)} mit ${Math.round(p.arriveSoc)} %.`,
      `${esc(msg)}: ${n} charging stop${n === 1 ? '' : 's'}${first ? `, next <b>${esc(first.c.name)}</b> (km ${Math.round(first.offKm)}, arrival ${Math.round(first.arriveSoc)} %)` : ''}. Arrival at destination ${fmtTime(p.arrival)} with ${Math.round(p.arriveSoc)} %.`), [['OK', () => {}]]);
    this.render();
  }
  // Automatische Prüfung: still rechnen; nur wenn sich die Ladestopps wirklich ändern, melden (einmal, nicht wiederholt)
  async autoReplan(kind, arr) {
    if (!this.gps || this.replanning) return;
    this.replanning = true; this.lastReplanT = Date.now();
    try {
      const r = await this.computeReplan();
      if (this.sameStops(r.p.stops, this.stops)) return;
      const key = r.p.stops.map(s => s.c.id).join();
      if (kind === 'more') {
        this.say(L('Der Verbrauch ist höher als geplant. Ich habe die Ladestopps angepasst.', 'Consumption is higher than planned. Charging stops adjusted.'));
        this.applyReplan(r, U('Höherer Verbrauch – Ladestopps angepasst', 'Higher consumption – charging stops adjusted'));
      } else if (!this.declined.has(key)) {
        const next = this.stops[0], f = r.p.stops[0];
        const what = !f ? U('kein Ladestopp mehr nötig', 'no charging stop needed any more')
          : r.p.stops.length < this.stops.length ? U(`${r.p.stops.length} statt ${this.stops.length} Ladestopps, nächster ${esc(f.c.name)}`, `${r.p.stops.length} instead of ${this.stops.length} charging stops, next ${esc(f.c.name)}`)
          : U(`nächster Ladestopp ${esc(f.c.name)} (km ${Math.round(f.offKm)})`, `next charging stop ${esc(f.c.name)} (km ${Math.round(f.offKm)})`);
        this.banner(U(`Weniger Verbrauch als geplant (Ankunft ${esc(next.c.name)} mit ca. ${Math.round(arr)} %). Vorschlag: <b>${what}</b>.`, `Less consumption than planned (arrival at ${esc(next.c.name)} with approx. ${Math.round(arr)} %). Suggestion: <b>${what}</b>.`),
          [[U('Übernehmen', 'Apply'), () => this.applyReplan(r, U('Ladestopps angepasst', 'Charging stops adjusted'))], [U('Behalten', 'Keep'), () => this.declined.add(key)]]);
      }
    } catch (e) { console.warn('replan', e); }
    finally { this.replanning = false; }
  }
  async availCheck() {
    const { hasLive, liveAvail } = await import('./ampwhere.js');
    if (!this.active || !hasLive(this.stops[0]?.c)) return;
    const s = this.stops[0];
    try { s.c.avail = await liveAvail(s.c, 30000); } catch { return; }
    this.renderNext();
    const a = s.c.avail;
    if (!a?.known) return;
    if (a.avail === 0 || a.oos >= a.total) {
      // bestes freies Ausweichziel suchen
      await Promise.allSettled(s.alts.filter(hasLive).slice(0, 6).map(async x => { x.avail = await liveAvail(x); }));
      const alt = s.alts.find(x => x.avail?.known && x.avail.avail >= 1 && x.maxKW >= Math.min(S.plan.minKW, s.c.maxKW));
      const why = a.oos >= a.total ? U('gestört', 'out of order') : U('alle belegt', 'all occupied');
      if (alt) {
        this.say(L(`Achtung: An ${s.c.name} sind ${why}. Ausweichen nach ${alt.name} möglich.`, `Attention: at ${s.c.name} all chargers are ${a.oos >= a.total ? 'out of order' : 'occupied'}. Alternative: ${alt.name}.`));
        this.banner(U(`${esc(s.c.name)}: ${why}. Ausweichen nach <b>${esc(alt.name)}</b> (${alt.avail.avail} von ${alt.avail.total} frei, ${Math.round(alt.maxKW)} kW)?`, `${esc(s.c.name)}: ${why}. Switch to <b>${esc(alt.name)}</b> (${alt.avail.avail} of ${alt.avail.total} free, ${Math.round(alt.maxKW)} kW)?`), [[U('Wechseln', 'Switch'), () => this.switchStop(alt)], [U('Behalten', 'Keep'), () => {}]]);
      } else this.banner(U(`${esc(s.c.name)}: ${why}. Kein freier Ausweichlader in der Nähe bekannt.`, `${esc(s.c.name)}: ${why}. No free alternative charger known nearby.`), [[U('Neu planen', 'Replan'), () => this.replanFromHere(U('Neu geplant', 'Replanned'))]]);
    }
  }
  // Alle 5 min: aktuelle Route mit Verkehr neu bewerten. Gleicher Weg → still übernehmen (neue Zeiten).
  // Anderer, mindestens 3 min schnellerer Weg → anbieten (Übernehmen / Ablehnen, nach 15 s automatisch übernehmen).
  async trafficCheck() {
    if (!this.active || !TT.hasKey() || this.rerouting || !this.gps) return;
    const end = this.cumd[this.cumd.length - 1];
    const beforeSec = this.remainingSec(end), restM = end - this.offM;
    let cand;
    try { cand = await this.routeFromHere(); } catch { return; }
    if (!cand) return;
    const gain = beforeSec - cand.sec;
    const samePath = Math.abs(cand.km * 1000 - restM) < Math.max(400, restM * 0.02);
    if (samePath || gain < 180) {
      const delay = cand.sec - beforeSec;
      if (samePath) { this.setRoute(cand, this.stops); this.render(); }
      if (delay > 300) this.say(L(`Verkehr: etwa ${Math.round(delay / 60)} Minuten Verzögerung.`, `Traffic: about ${Math.round(delay / 60)} minutes delay.`));
      return;
    }
    const min = Math.round(gain / 60);
    const take = () => { clearInterval(this.offerT); this.setRoute(cand, this.stops); this.offCount = 0; this.spoken.clear(); this.saveResume(); this.render(); toast(U('Schnellere Route übernommen', 'Faster route applied')); };
    this.say(L(`Schnellere Route gefunden, ${min} Minuten schneller.`, `Faster route found, saves ${min} minutes.`));
    let n = 15; const auto = S.plan.autoFaster !== false;
    const draw = () => this.banner(U(`Schnellere Route: <b>${min} min</b> schneller (${fmtNum(cand.km, 0)} km).${auto ? ` Übernehme in ${n} s …` : ''}`, `Faster route: <b>${min} min</b> quicker (${fmtNum(cand.km, 0)} km).${auto ? ` Applying in ${n} s …` : ''}`), [[U('Übernehmen', 'Apply'), take], [U('Anzeigen', 'Show'), () => { clearInterval(this.offerT); this.map?.overview(cand.points); setTimeout(draw, 50); }], [U('Ablehnen', 'Decline'), () => clearInterval(this.offerT)]]);
    draw();
    clearInterval(this.offerT);
    if (auto) this.offerT = setInterval(() => { n--; if (n <= 0) { take(); $('#navBanner').classList.add('hidden'); } else if (!$('#navBanner').classList.contains('hidden')) draw(); else clearInterval(this.offerT); }, 1000);
  }
  async routeFromHere() {
    const rest = [...this.stops.map(s => ({ p: s.c, off: Math.max(s.routeOff, this.offM + 1) })), ...this.vias.map(v => ({ p: v, off: this.cumd[this.nearest(v, 0, this.route.points.length - 1)] })).filter(x => x.off > this.offM)].sort((a, b) => a.off - b.off);
    const [rt] = await TT.route([this.gps, ...rest.map(r => r.p), this.dest], { ...this.app.lastOpt, alternatives: 0, heading: (this.gps.speed ?? 0) >= 15 ? this.gps.heading : null, departAt: null });
    return rt;
  }
  async switchStop(c) {
    const s = this.stops[0];
    this.stops[0] = { ...s, c, alts: (s.alts || []).filter(x => x.id !== c.id).concat([s.c]), arrived: false };
    this.app.avoid.add(s.c.id); this.declined?.add?.(this.stops.map(x => x.c.id).join());
    this.lastReplanT = Date.now();   // gerade bewusst gewählt: nicht gleich wieder umplanen
    await this.reroute(U('Ladestopp gewechselt: ', 'Charging stop changed: ') + c.name);
    this.say(L(`Neuer Ladestopp: ${c.name}.`, `New charging stop: ${c.name}.`));
  }
  async reroute(msg) {
    if (!this.gps) return;
    this.rerouting = true;
    try {
      const rest = [...this.stops.map(s => ({ p: s.c, off: Math.max(s.routeOff, this.offM + 1), s })), ...this.vias.map(v => ({ p: v, off: this.cumd[this.nearest(v, 0, this.route.points.length - 1)] })).filter(x => x.off > this.offM)].sort((a, b) => a.off - b.off);
      this.vias = this.vias.filter(v => rest.some(r => r.p === v));
      const locs = [this.gps, ...rest.map(r => r.p), this.dest];
      const [rt] = await TT.route(locs, { ...this.app.lastOpt, alternatives: 0, heading: (this.gps.speed ?? 0) >= 15 ? this.gps.heading : null, departAt: null });
      this.setRoute(rt, this.stops); this.saveResume();
      this.offCount = 0; this.spoken.clear();
      if (msg) toast(msg);
      this.render();
    } catch (e) { this.rerouteFailT = Date.now(); if (msg) toast(U('Neuberechnung fehlgeschlagen: ', 'Rerouting failed: ') + e.message + U(' – nächster Versuch in 30 s', ' – retrying in 30 s')); }
    finally { this.rerouting = false; }
  }
  async replanFromHere(msg) {
    if (!this.gps) return toast(U('Kein GPS.', 'No GPS.'));
    if (this.replanning) return toast(U('Neuplanung läuft schon …', 'Re-planning already running …'));
    this.replanning = true; this.lastReplanT = Date.now();
    toast(U('Plane neu …', 'Re-planning …'));
    try { this.applyReplan(await this.computeReplan(), msg); }
    catch (e) { toast(U('Neuplanung fehlgeschlagen: ', 'Re-planning failed: ') + e.message); }
    finally { this.replanning = false; }
  }
  banner(html, buttons = []) {
    const b = $('#navBanner'); b.classList.remove('hidden');
    b.innerHTML = `<div class="grow">${html}</div>` + buttons.map((x, i) => `<button class="btn ${i === 0 ? 'primary' : ''}" data-b="${i}">${x[0]}</button>`).join('');
    b.querySelectorAll('[data-b]').forEach(el => el.onclick = () => { b.classList.add('hidden'); buttons[+el.dataset.b][1](); });
  }

  // ---------- Warnungen: Tempolimit, Blitzer, Vorwärmen ----------
  async updateCountry() { if (this.gps) { const c = await TT.countryAt(this.gps); if (c) { this.country = c; this.renderTiles(); } } }
  radarAllowed() { return S.warn.radar && this.country && S.warn.radarCountries.includes(this.country); }
  async loadCams() {
    this.cams = [];
    if (!S.warn.radar) return;
    try { this.cams = await TT.speedCameras(this.route.points); this.projectCams(); this.drawRoute(); } catch {}
  }
  projectCams() {
    if (!this.cams?.length || !this.cumd) return;
    for (const c of this.cams) { const i = this.nearest(c, 0, this.route.points.length - 1); c.on = TT.dist(c, this.route.points[i]) < 60; c.routeOff = this.cumd[i]; }
  }
  checkCams() {
    if (!this.radarAllowed() || !this.cams?.length) return;
    for (const c of this.cams) {
      if (!c.on) continue;
      const d = c.routeOff - this.offM;
      if (d < 0 || d > 900) continue;
      for (const th of [800, 300]) {
        const k = 'cam' + c.id + '@' + th;
        if (d <= th && !this.spoken.has(k)) { this.spoken.add(k); this.say(L(`Blitzer in ${Math.round(d / 50) * 50} Metern${c.max ? ', erlaubt ' + c.max : ''}.`, `Speed camera in ${Math.round(d / 50) * 50} metres${c.max ? ', limit ' + c.max : ''}.`)); return; }
      }
    }
  }
  currentLimit() {
    const ls = this.route?.limits; if (!ls?.length) return null;
    const l = ls.find(x => this.cumd[x.from] <= this.offM + 5 && this.offM <= this.cumd[x.to]);
    return l ? { kmh: l.kmh, key: l.from } : null;
  }
  checkSpeed() {
    const lim = this.currentLimit(); this.limit = lim?.kmh || null;
    if (!S.warn.speed || !lim) return;
    const v = obd.connected && obd.data.speed != null ? obd.data.speed : this.gps?.speed;
    if (v == null) return;
    if (v > lim.kmh + (S.warn.speedTol || 5)) {
      this.overSince = this.overSince || Date.now();
      const k = 'lim' + lim.key, last = this.limSaid?.[k] || 0;
      if (Date.now() - this.overSince > 4000 && Date.now() - last > 60000) {
        this.limSaid = { ...(this.limSaid || {}), [k]: Date.now() };
        this.say(L(`Achtung, Tempolimit ${lim.kmh}.`, `Speed limit ${lim.kmh}.`));
      }
    } else this.overSince = null;
  }
  // Vorlauf in Minuten: etwa 2 min je Grad bis ~30 °C (Schnellladen), bei Kälte draußen 5 min mehr; 10–45 min
  preheatLead(bt) {
    if (bt == null) return 30;
    const need = 30 - bt; if (need <= 2) return 0;
    const cold = (this.app.tempC ?? 10) < 5 ? 5 : 0;
    return Math.min(45, Math.max(10, Math.round(need * 2) + cold));
  }
  checkPreheat() {
    if (S.warn.preheat === false) return;
    const s = this.stops[0]; if (!s || s.arrived) return;
    const bt = obd.data.batTMax ?? lastCar()?.batTMax ?? null;
    const etaMin = this.remainingSec(s.routeOff) / 60, lead = this.preheatLead(bt);
    if (!s.preAt && lead && etaMin <= lead && etaMin > 3) {
      s.preAt = Date.now(); s.preT0 = bt; s.preC0 = obd.data.coolant ?? null;
      this.say(L(`In etwa ${Math.round(etaMin)} Minuten Ladestopp ${s.c.name}. Jetzt im Auto das Akku-Vorwärmen starten, oder die Station in der XPENG-Navigation als Ziel setzen.`, `Charging stop ${s.c.name} in about ${Math.round(etaMin)} minutes. Start battery preconditioning in the car now, or set the station as destination in the XPENG navigation.`));
      this.banner(U(`❄ <b>Akku vorwärmen:</b> jetzt im Auto starten oder ${esc(s.c.name)} in der <b>XPENG-Navigation</b> als Ziel setzen (Ankunft in ca. ${Math.round(etaMin)} min${bt != null ? ', Akku ' + Math.round(bt) + ' °C' : ''}). Danach wieder hierher – die Navigation läuft weiter.`, `❄ <b>Precondition battery:</b> start it in the car now or set ${esc(s.c.name)} in the <b>XPENG navigation</b> (arrival in about ${Math.round(etaMin)} min${bt != null ? ', battery ' + Math.round(bt) + ' °C' : ''}). Then come back here – navigation keeps running.`), [[U('Ist gestartet', 'Started'), () => {}]]);
    } else if (s.preAt && !s.preWarned && bt != null && s.preT0 != null && Date.now() - s.preAt > 12 * 60000 && bt - s.preT0 < 2 && bt < 20 && !(obd.data.coolant != null && s.preC0 != null && obd.data.coolant - s.preC0 >= 5) && (obd.age ?? 99) < 30) {
      s.preWarned = true;
      this.say(L('Der Akku wird nicht wärmer. Ist die Ladestation in der XPENG-Navigation als Ziel gesetzt?', 'The battery is not warming up. Is the charger set as destination in the XPENG navigation?'));
      this.banner(`Akku wärmt nicht vor (${Math.round(s.preT0)} → ${Math.round(bt)} °C). Ladestation in der XPENG-Navigation als Ziel setzen.`, [['OK', () => {}]]);
    }
  }

  // ---------- Anzeige ----------
  render() { const st = $('#navStage'); if (st && st.classList.contains('idle') === this.active) { st.classList.toggle('idle', !this.active); setTimeout(() => this.map?.resize(), 60); } this.renderIdle(); this.updateViewBtn(); $('#btnNavEnd').classList.toggle('hidden', !this.active); $('#btnReplan').classList.toggle('hidden', !this.active); $('#btnRepeat').classList.toggle('hidden', !this.active); this.renderInstr(); this.renderNext(); this.renderTiles(); this.renderDest(); this.renderTraffic(); }
  renderInstr() {
    const box = $('#instr');
    const n = this.active && this.nextInstr();
    if (!n) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const en = S.uiLang === 'en';   // Bildschirmtexte in der App-Sprache (die Anweisung selbst kommt von TomTom in der Ansage-Sprache)
    const dist = n.d < 30 ? `<span>${en ? 'Now' : 'Jetzt'}</span>` : n.d >= 1000 ? `${fmtNum(n.d / 1000, n.d >= 10000 ? 0 : 1)}<small>km</small>` : `${Math.round(n.d / 10) * 10}<small>m</small>`;
    // Fahrspuren: Abschnitt kurz vor dem Manöver
    let lanes = null;
    if (n.d < 2500 && this.route.lanes?.length) {
      const sec = this.route.lanes.find(l => this.cumd[l.from] <= n.i.off + 30 && this.cumd[l.to] >= n.i.off - 400);
      if (sec) lanes = sec.lanes;
    }
    const light = svg => document.documentElement.dataset.theme !== 'light' ? svg : svg.replace(/#ffffff55/g, '#16181b33').replace(/#ffffff80|#ffffff70/g, '#16181b80').replace(/#fff(?![0-9a-f])/gi, '#16181b');
    const shields = (n.i.road || '').split(/[\s/,]+/).filter(Boolean).slice(0, 2).map(roadShield).join('');
    const street = n.i.street || n.i.sign || n.i.msg;
    const rb = n.i.rbExit ? `<div class="rb">${en ? `Exit ${n.i.rbExit}` : `${n.i.rbExit}. Ausfahrt`}${n.i.sign ? ' · ' + esc(n.i.sign) : ''}</div>` : (n.i.sign && n.i.street ? `<div class="rb">${esc(n.i.sign)}</div>` : '');
    // Fortschritt und Ankunft am Ziel (wie XPENG)
    const end = this.cumd[this.cumd.length - 1] || 1;
    const remM = Math.max(0, end - this.offM);
    const charge = this.stops.reduce((a, s) => a + s.min * 60, 0);
    const remS = this.remainingSec(end) + charge;
    const arrSoc = this.plan?.arriveSoc;
    const compact = $('#navStage')._cls === 'w-s';
    box.innerHTML = `<div class="ninstr">
        <div class="arrow">${light(maneuverSVG(n.i))}</div>
        <div class="dist">${dist}</div>
        <div class="nxt${n.after && n.after.off - n.i.off < 300 ? ' soon' : ''}">${n.after && (n.after.off - n.i.off < 300 || !compact) ? `${n.after.off - n.i.off < 300 ? (en ? 'then' : 'dann') : (en ? 'Next' : 'Danach')}${light(maneuverSVG(n.after, n.after.off - n.i.off < 300 ? 34 : 26))}${n.after.off - n.i.off < 300 ? `<small>${Math.max(10, Math.round((n.after.off - n.i.off) / 10) * 10)} m</small>` : ''}` : ''}</div>
        <div class="road">${shields}<span>${esc(street)}</span></div>
        ${rb}
      </div>
      ${lanes ? `<div class="lanesWrap">${lanesHTML(lanes)}</div>` : ''}
      <div class="nprog"><i style="width:${Math.min(100, Math.round(this.offM / end * 100))}%"></i></div>
      <div class="nmeta"><span>${fmtNum(remM / 1000, remM >= 10000 ? 0 : 1)} km · ${fmtDur(remS)}</span><b>${fmtTime(Date.now() + remS * 1000)}</b></div>
      ${arrSoc != null && !compact ? `<div class="nsoc"><b>⚡ ${Math.round(arrSoc)} %</b> ${en ? 'on arrival' : 'bei Ankunft'}${this.stops.length ? ` · ${this.stops.length} ${en ? 'charging stop' + (this.stops.length > 1 ? 's' : '') : 'Ladestopp' + (this.stops.length > 1 ? 's' : '')}` : ''}</div>` : ''}`;
    this.renderNextPill();
  }
  // Tipp auf „Nächster Ladestopp“: Lader im Umkreis von 20 km um den Stopp (entlang der Route) zur Auswahl
  async openStopPicker() {
    const s = this.active && this.stops[0]; if (!s) return;
    const pool = new Map();
    for (const c of [...(this.plan?.chargers || []), ...(s.alts || [])]) if (c && c.lat != null) pool.set(c.id, c);
    const minKW = Math.min(S.plan.minKW || 50, 50);
    const list = [...pool.values()].map(c => ({ c, off: this.offOf(c) }))
      .filter(x => x.off > this.offM + 500 && Math.abs(x.off - s.routeOff) <= 20000 && (x.c.maxKW >= minKW || x.c.maxKW === 0) && !this.app.avoid?.has(x.c.id))
      .filter((x, i, a) => a.findIndex(y => TT.dist(y.c, x.c) < 150) === i)   // doppelte Einträge (Ampwhere + OCM) zusammenfassen
      .sort((a, b) => a.off - b.off).slice(0, 14);
    const back = document.createElement('div'); back.className = 'ctlBackdrop';
    const pop = document.createElement('div'); pop.className = 'ctlPop stopPick';
    const close = () => { back.remove(); pop.remove(); };
    const draw = () => {
      pop.innerHTML = `<div class="spHead"><b>${U('Lader um den nächsten Stopp (± 20 km)', 'Chargers around the next stop (± 20 km)')}</b><button class="spX" aria-label="close">✕</button></div><div class="spList">` + (list.length ? list.map((x, i) => {
        const a = x.c.avail, cur = x.c.id === s.c.id || TT.dist(x.c, s.c) < 150, dKm = (x.off - this.offM) / 1000, arr = this.socAt(x.off);
        const pr = priceFor(x.c);
        return `<button class="spRow ${cur ? 'on' : ''}" data-i="${i}"><span class="cdot" style="background:${x.c.prov?.color || '#888'}"></span><span class="spTx"><b>${esc(x.c.name)}</b><span class="small muted">${esc(x.c.prov?.name || '')} · ${Math.round(x.c.maxKW)} kW · ${U('in', 'in')} ${fmtNum(dKm, 0)} km${arr != null ? ` · ${U('Ankunft', 'arrival')} ${Math.round(arr)} %` : ''}${pr.price ? ` · ${fmtNum(pr.price, 2)} ${pr.cur}/kWh` : ''}</span>${a?.known ? `<span class="${a.avail ? 'ok' : 'bad'} small">● ${U(`${a.avail} von ${a.total} frei`, `${a.avail} of ${a.total} free`)}</span>` : ''}</span>${cur ? `<span class="spTag">${U('gewählt', 'chosen')}</span>` : ''}</button>`;
      }).join('') : `<div class="small muted" style="padding:14px">${U('Keine weiteren Lader in diesem Bereich bekannt.', 'No other chargers known in this area.')}</div>`) + '</div>';
      pop.querySelector('.spX').onclick = close;
      pop.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
        const x = list[+b.dataset.i]; close();
        if (x.c.id === s.c.id || TT.dist(x.c, s.c) < 150) return;
        this.switchStop(x.c);
      });
    };
    back.onclick = close;
    document.body.append(back, pop); draw();
    // Belegung der angezeigten Lader nachladen
    try {
      const { hasLive, liveAvail } = await import('./ampwhere.js');
      await Promise.allSettled(list.filter(x => hasLive(x.c) && !x.c.avail?.known).slice(0, 8).map(async x => { x.c.avail = await liveAvail(x.c); }));
      if (pop.isConnected) draw();
    } catch {}
  }
  renderNextPill() {
    const el = $('#nextPill'); const s = this.active && this.stops[0];
    if (!el.onclick) { el.onclick = () => this.openStopPicker(); el.setAttribute('role', 'button'); el.style.cursor = 'pointer'; }
    if (!s || $('#navStage')._cls === 'w-l') { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const dKm = Math.max(0, (s.routeOff - this.offM) / 1000), a = s.c.avail;
    el.innerHTML = `<div class="lpl"><span>⚡ ${U('Nächster Ladestopp', 'Next charging stop')}</span></div><div class="nm">${esc(s.c.name)}</div>`
      + `<div class="lps">${fmtNum(dKm, dKm >= 10 ? 0 : 1)} km · ${(() => { const v = this.socAt(s.routeOff); return v == null ? '?' : Math.round(v); })()} % → ${s.target} %${a?.known ? ` · <span class="${a.avail ? 'ok' : 'bad'}">${U(`${a.avail}/${a.total} frei`, `${a.avail}/${a.total} free`)}</span>` : ''}</div>`;
  }
  // Ohne aktive Navigation: Schnellstart (geplante Route oder Ziel aus dem Adressbuch mit einem Tipp)
  renderIdle(force = false) {
    const el = $('#navIdle');
    if (this.active) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const p = this.app.plans?.[this.app.sel], dest = this.app.dest;
    // Favoriten (max. 6) + die letzten 3 Ziele – sonst wird das Fenster zu groß
    const recent = (S.recent || []).filter(r => !(S.favorites || []).some(f => Math.abs(f.lat - r.lat) < 1e-4 && Math.abs(f.lon - r.lon) < 1e-4)).slice(0, 3);
    const places = [...(S.favorites || []).slice(0, 6), ...recent.map(r => ({ ...r, _recent: true }))];
    const key = JSON.stringify([places.map(f => f.name + f.lat), !!(p && dest), dest?.name, S.uiLang]);
    if (!force && key === this._idleKey && el.innerHTML) return;   // nur neu zeichnen, wenn sich etwas geändert hat
    this._idleKey = key;
    el.innerHTML = `<h3>${U('Wohin?', 'Where to?')}</h3><div class="qgo">
      ${p && dest ? `<button class="go" data-go="plan">▶ ${U('Starten', 'Start')}: ${esc(dest.name.split(',')[0])}</button>` : ''}
      ${places.map((f, i) => `<button data-qi="${i}" title="${esc(f.addr || f.name)}">${f._recent ? '🕘 ' : '★ '}${esc((f.name || '').split(',')[0])}</button>`).join('')}
      </div>${places.length ? '' : `<div class="small">${U('Ziele unter „Planen“ → „Meine Orte“ speichern – dann reicht hier ein Tipp.', 'Save places under “Plan” → “My places” – then one tap here starts navigation.')}</div>`}`;
    el.querySelector('[data-go]')?.addEventListener('click', () => this.start());
    // Lange drücken (0,8 s) auf ein letztes Ziel: „✕ Entfernen“ – nochmal tippen löscht es aus „Zuletzt“
    el.querySelectorAll('[data-qi]').forEach(b => {
      const f = places[+b.dataset.qi]; let lp;
      b.addEventListener('pointerdown', () => { lp = setTimeout(() => {
        if (!f._recent) { toast(U('Favoriten bearbeitest du unter „Planen“ → „Meine Orte“.', 'Edit favourites under “Plan” → “My places”.')); b.dataset.lp = 'fav'; return; }
        b.style.width = b.offsetWidth + 'px';   // Breite halten, sonst rutscht der Knopf in eine andere Zeile
        b.dataset.lp = 'del'; b.classList.add('del'); b.textContent = U('✕ Entfernen', '✕ Remove');
        setTimeout(() => { if (b.isConnected && b.dataset.lp === 'del') this.renderIdle(true); }, 4000);
      }, 800); });
      ['pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => clearTimeout(lp)));
      // Loslassen nach dem Halten erzeugt einen Klick – den einen ignorieren (falls er kommt, sonst nach 350 ms vergessen)
      b.addEventListener('pointerup', () => { clearTimeout(lp); if (b.dataset.lp && !b.dataset.released) { b.dataset.released = '1'; b._skip = true; setTimeout(() => { b._skip = false; }, 350); } });
      b.addEventListener('contextmenu', e => e.preventDefault());
    });
    el.querySelectorAll('[data-qi]').forEach(b => b.onclick = async () => {
      const f = places[+b.dataset.qi];
      if (b._skip) { b._skip = false; return; }
      if (b.dataset.lp === 'fav') { delete b.dataset.lp; delete b.dataset.released; return; }
      if (b.dataset.lp === 'del' && b.classList.contains('del')) {
        S.recent = S.recent.filter(r => !(Math.abs(r.lat - f.lat) < 1e-4 && Math.abs(r.lon - f.lon) < 1e-4)); save();
        toast(U('Aus „Zuletzt“ entfernt', 'Removed from recent')); this.renderIdle(true); return;
      }
      b.disabled = true; b.textContent = S.uiLang === 'en' ? 'Planning …' : 'Plane …';
      try { await this.app.quickGo(f); } catch (e) { toast(e.message); } finally { this._idleKey = null; this.render(); }
    });
  }
  renderNext() {
    const el = $('#nextStop');
    if (!this.active) { el.innerHTML = ''; return; }
    const s = this.stops[0];
    if (!s) { el.innerHTML = '<div class="lbl">Ladestopps</div><div class="val" style="font-size:24px">Kein weiterer Ladestopp</div>'; return; }
    const dKm = Math.max(0, (s.routeOff - this.offM) / 1000);
    const eta = Date.now() + this.remainingSec(s.routeOff) * 1000;
    const arr = this.socAt(s.routeOff);
    const a = s.c.avail;
    const total = this.plan.stops.length, idx = total - this.stops.length + 1;
    el.innerHTML = `<div class="lbl">${U(`Nächster Ladestopp (${idx} von ${total})`, `Next charging stop (${idx} of ${total})`)}</div>
      <div style="font-size:17px;font-weight:700;margin-top:2px"><span class="sw" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${s.c.prov.color}"></span> ${esc(s.c.name)}</div>
      <div class="huge">${fmtNum(dKm, dKm < 10 ? 1 : 0)} km</div>
      <div>${fmtTime(eta)} · ${U('Ankunft mit', 'arrival with')} <b>${arr != null ? Math.round(arr) : Math.round(s.arriveSoc)} %</b>${arr == null ? ` <span class="small muted">(${U('Plan', 'plan')})</span>` : ''}</div>
      <div class="small muted">${U('laden auf', 'charge to')} ${s.target} % · ${U('ca.', 'approx.')} ${Math.round(s.min)} min · ${Math.round(s.c.maxKW)} kW${this.preheatLead(obd.data.batTMax ?? lastCar()?.batTMax ?? null) ? ` · ❄ ${U('vorwärmen ab', 'precondition from')} ${fmtTime(eta - this.preheatLead(obd.data.batTMax ?? lastCar()?.batTMax ?? null) * 60000)}` : ''}</div>
      ${s.preAt && s.preT0 != null && (obd.data.batTMax ?? null) != null ? `<div class="small ${obd.data.batTMax - s.preT0 >= 2 ? 'ok' : 'warn'}">❄ ${U('Akku', 'Battery')} ${Math.round(s.preT0)} → ${Math.round(obd.data.batTMax)} °C ${obd.data.batTMax - s.preT0 >= 2 ? U('↑ wärmt vor', '↑ warming up') : U('… noch nicht wärmer', '… not warmer yet')}</div>` : ''}
      ${a?.known ? `<div class="${a.avail ? 'ok' : 'bad'}" style="font-size:17px;font-weight:700">${U(`${a.avail} von ${a.total} frei`, `${a.avail} of ${a.total} free`)} <span class="small muted">· ${fmtTime(a.at)}</span></div>` : `<div class="small muted">${U('Belegung unbekannt', 'Availability unknown')}</div>`}
      <details class="mt"><summary class="small" style="color:var(--acc)">${U('Alle Stopps bis zum Ziel', 'All stops to destination')} (${this.stops.length + 1})</summary>${this.stops.map((x, i) => `<div class="small" style="padding:6px 0;border-bottom:1px solid #2a3039"><b>${i + 1}. ${esc(x.c.name)}</b> · km ${fmtNum((x.routeOff - this.offM) / 1000, 0)} · ${U('auf', 'to')} ${x.target} %${i === 0 ? '' : ` <button class="btn" style="min-height:32px;padding:2px 8px" data-skip="${i}">${U('entfernen', 'remove')}</button>`}</div>`).join('')}<div class="small" style="padding:6px 0">🏁 ${esc(this.dest?.name || '')}</div>
      <div class="row mt"><a class="btn" target="_blank" href="${gmaps(s.c, this.gps)}">Google Maps</a><button class="btn" id="btnStopAlt">${U('Ausweichlader', 'Alternative charger')}</button></div></details>`;
    el.querySelectorAll('[data-skip]').forEach(b => b.onclick = () => { this.stops.splice(+b.dataset.skip, 1); this.reroute(U('Stopp entfernt', 'Stop removed')); });
    const ba = el.querySelector('#btnStopAlt');
    if (ba) ba.onclick = () => this.openStopPicker();
  }
  renderStat() {
    const el = $('#navStat'); if (!el) return;
    const age = obd.age;
    // kurz und eindeutig; parkt das Auto, schlafen die Steuergeräte – dann kommen keine Werte, obwohl der Adapter verbunden ist
    el.innerHTML = !obd.supported ? '' : obd.connected && age != null && age < 10 ? `<span class="ok">● OBD live</span>`
      : obd.connected && (age == null || age < 60) ? `<span class="warn">● ${age == null ? U('verbinde …', 'connecting …') : U(`${Math.round(age)} s alt`, `${Math.round(age)} s old`)}</span>`
      : obd.connected ? `<span class="warn">● ${U('keine Werte – Auto aus?', 'no data – car off?')}</span>`
      : obd.device && !obd.userOff ? `<span class="bad">● ${U('getrennt', 'lost')}</span>`
      : `<span class="bad">● ${U('OBD aus', 'OBD off')}</span>`;
    $('#tBatLbl').textContent = U('Akku', 'Battery');
    $('#navNet').textContent = U('kein Internet', 'no internet');
    $('#navNet').classList.toggle('hidden', net.online);
  }
  renderTiles() {
    const d = obd.data;
    const sp = d.speed != null && obd.connected ? d.speed : this.gps?.speed;
    $('#tSpeed').textContent = sp != null ? Math.round(sp) : '–';
    const lim = this.active ? (this.currentLimit()?.kmh ?? null) : null; const over = lim && sp != null && sp > lim + (S.warn.speedTol || 5);
    $('#tLimit').innerHTML = lim ? `<div class="sign ${over ? 'over' : ''}">${lim}</div>` : `<div class="small">${U('kein Limit', 'no limit')}</div>`;
    const radar = S.warn.radar ? (this.radarAllowed() ? U('Blitzer-Warnung an', 'Speed camera alerts on') + (this.cams?.length ? ' · ' + this.cams.filter(c => c.on).length + U(' an der Route', ' on route') : '') : U('Blitzer-Warnung aus', 'Speed camera alerts off') + (this.country ? U(` (in ${this.country} nicht erlaubt)`, ` (not allowed in ${this.country})`) : '')) : '';
    $('#tRadar').textContent = radar; $('#tRadar').classList.toggle('hidden', !radar || !this.active);
    const live = this.liveSoc();
    const lc = lastCar();
    $('#tSoc').textContent = live != null ? Math.round(live) + ' %' : (lc?.soc != null ? Math.round(lc.soc) + ' %' : '–');
    const bt = d.batTMax ?? lc?.batTMax;
    $('#tPow').textContent = d.powerKW != null && obd.connected && (obd.age ?? 99) < 60 ? `${fmtNum(d.powerKW)} kW` : '';
    // eine Zeile: Akkutemperatur (farbig nach Ladetauglichkeit) · Kühlung – ohne Live-Werte: Stand von wann
    const temp = bt != null ? `<span class="${bt < 15 ? 'bad' : bt < 25 ? 'warn' : 'ok'}">${U('Akku', 'Battery')} ${Math.round(bt)} °C</span>${d.coolant != null && obd.connected ? ` · ${U('Kühlung', 'Coolant')} ${Math.round(d.coolant)} °C` : ''}` : '';
    $('#tBat').innerHTML = live != null ? (temp || U('live vom Auto', 'live from car'))
      : lc ? `${U('Stand', 'as of')} ${fmtTime(lc.t)}${temp ? ' · ' + temp : ''}`
      : obd.supported ? `<b style="color:var(--link)">${U('Tippen: OBD verbinden', 'Tap: connect OBD')}</b>` : U('OBD nicht verbunden', 'OBD not connected');
  }
  renderDest() {
    const el = $('#destTile');
    if (!this.active) { el.innerHTML = ''; el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const end = this.cumd[this.cumd.length - 1];
    const charge = this.stops.reduce((a, s) => a + s.min * 60, 0);
    const eta = Date.now() + (this.remainingSec(end) + charge) * 1000;
    el.innerHTML = `<div class="lbl">${U('Ziel', 'Destination')} · ${fmtNum((end - this.offM) / 1000, 0)} km</div><div class="val">${fmtTime(eta)}</div><div class="small muted">${U('Ankunft mit ca.', 'Arrival with approx.')} ${Math.round(this.plan.arriveSoc)} %${this.ratio && Math.abs(this.ratio - 1) > 0.05 ? ` · ${U('Verbrauch', 'consumption')} ${this.ratio > 1 ? '+' : ''}${Math.round((this.ratio - 1) * 100)} % ${U('zum Plan', 'vs. plan')}` : ''}</div>`;
  }
  renderTraffic() {
    const el = $('#trafficTile');
    if (!this.active) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const ahead = (this.route.traffic || []).filter(t => this.cumd[t.to] > this.offM && t.sec >= 60);
    if (!ahead.length) { el.innerHTML = `<div class="lbl">${U('Verkehr', 'Traffic')}</div><div class="ok" style="font-size:20px;font-weight:700">${U('frei', 'clear')}</div>`; return; }
    const t = ahead[0];
    el.innerHTML = `<div class="lbl">${U('Verkehr', 'Traffic')}${TT.hasKey() ? ' · TomTom' : ''}</div><div class="${t.sec > 600 ? 'bad' : 'warn'}" style="font-size:20px;font-weight:700">${t.cat === 'ROAD_WORK' ? U('Baustelle', 'Roadworks') : t.cat === 'ROAD_CLOSURE' ? U('Sperrung', 'Closure') : U('Stau', 'Jam')} +${fmtDur(t.sec)}</div><div class="small muted">${U('in', 'in')} ${fmtNum((this.cumd[t.from] - this.offM) / 1000, 1)} km · ${fmtNum((this.cumd[t.to] - this.cumd[t.from]) / 1000, 1)} ${U('km lang', 'km long')}${ahead.length > 1 ? ` · ${U('insgesamt', 'total')} +${fmtDur(ahead.reduce((a, x) => a + x.sec, 0))}` : ''}</div>`;
  }

  // ---------- Lader in der Nähe ----------
  async loadNear() {
    const list = $('#nearList');
    const c = this.nearMode === 'dest' ? (this.dest || this.app.dest) : (this.gps || this.app.gps);
    if (!c) { list.innerHTML = `<div class="small muted mt">${this.nearMode === 'dest' ? 'Kein Ziel gesetzt.' : 'Warte auf GPS …'}</div>`; return; }
    list.innerHTML = '<div class="small muted mt">Suche Schnelllader …</div>';
    try {
      const r = this.nearMode === 'dest' ? 20000 : 25000;
      const minKW = $('#nearAC').checked ? 3 : 50;
      // Zuerst die freien Quellen: Ampwhere (mit Live-Belegung), Open Charge Map, offizielle Daten – gleichzeitig.
      // TomTom (knappes Suchkontingent) nur, wo Ampwhere nicht abdeckt und die anderen zu wenig finden.
      const A = await import('./ampwhere.js'), O = await import('./official.js');
      const [amp, ocm, off] = await Promise.all([
        A.ampNear(c, r / 1000, minKW).catch(() => []),
        TT.chargersNearOCM(c, r, minKW).catch(() => []),
        O.officialNear(c, r / 1000, minKW).catch(() => []),
      ]);
      let cs = TT.mergeSources(TT.mergeSources(amp, ocm), off);
      if (!A.ampCovers([c]) && cs.length < 5 && !TT.searchBlocked()) {
        try { const tt = await TT.chargersNear(c, r, minKW); cs = TT.mergeSources(tt, cs); } catch (e) { console.warn(e.message); }
      }
      try { await O.attachOfficial(cs); await A.attachAmp(cs); } catch {}
      const { providerOf } = await import('./store.js');
      cs.forEach(x => { x.prov = providerOf(x.name, x.brands); x.d = TT.dist(c, x); });
      cs = cs.filter(x => S.providers[x.prov.id]?.on !== false);
      this.rankNear(cs, c);
      cs = cs.sort((a, b) => a.score - b.score).slice(0, 15);
      if (!TT.searchBlocked()) await Promise.allSettled(cs.filter(x => x.availId && !x.avail?.known).map(async x => { x.avail = await TT.availability(x.availId); }));
      const soc = this.liveSoc() ?? lastCar()?.soc;
      list.innerHTML = cs.map((x, i) => {
        const a = x.avail, col = !a?.known ? 'muted' : a.avail >= 2 ? 'ok' : a.avail === 1 ? 'warn' : 'bad';
        const arr = soc != null && this.nearMode === 'here' ? ` · an ca. ${Math.round(soc - x.driveM / 1000 * (this.kWhPerM ? this.kWhPerM * 1000 * (this.ratio || 1) : 0.2) / S.vehicle.capacity * 100)} %` : '';
        return `<div class="item"><span class="cdot" style="background:${x.prov.color}"></span><div><b>${esc(x.name)}</b><div class="small muted">${esc(x.address)}</div><div class="small">${x.where} · ${esc(x.prov.name)} · ${Math.round(x.maxKW)} kW${x.dc || x.maxKW > 43 ? '' : ' AC'}${arr}${(() => { const pr = priceFor(x); return pr.price ? ` · ${fmtNum(pr.price, 2)} ${pr.cur}/kWh` : ''; })()}</div>${a?.known ? `<div class="${col}" style="font-weight:700">● ${a.avail} von ${a.total} frei</div>` : '<div class="small muted">Belegung unbekannt</div>'}</div><button class="btn ${i === 0 ? 'on' : ''}" data-add="${i}">+ Stopp</button></div>`;
      }).join('') || '<div class="small muted mt">Keine Schnelllader gefunden.</div>';
      list.querySelectorAll('[data-add]').forEach(b => b.onclick = () => this.addStop(cs[+b.dataset.add]));
    } catch (e) { list.innerHTML = `<div class="bad small mt">${esc(e.message)}</div>`; }
  }
  // Lader bewerten: wie weit muss ich fahren (driveM) und wie viel Umweg kostet er (detourM)?
  // Mit Navigation: entlang der Route – Lader hinter mir kosten Hin- und Rückweg. Ohne: Fahrtrichtung, sonst Luftlinie.
  rankNear(cs, c) {
    const R = 1.3;   // Straße ist im Mittel ~30 % länger als die Luftlinie
    const km = m => fmtNum(m / 1000, 1);
    const routeOK = this.active && this.route && this.cumd && this.nearMode === 'here';
    const head = this.gps?.heading, moving = (this.gps?.speed ?? 0) >= 15 && Number.isFinite(head);
    for (const x of cs) {
      if (routeOK) {
        const i = this.nearest(x, 0, this.route.points.length - 1);
        const perp = TT.dist(x, this.route.points[i]) * R, along = this.cumd[i] - this.offM;
        if (along >= -150) {
          x.driveM = along + perp; x.detourM = 2 * perp; x.behind = false;
          x.where = perp < 300 ? `an der Strecke in ${km(along)} km` : `an der Strecke in ${km(along)} km · Umweg ${km(x.detourM)} km`;
        } else {
          const back = (-along) + perp;   // zurück bis zur Abzweigung plus hin
          x.driveM = back; x.detourM = 2 * back; x.behind = true;
          x.where = `<span class="warn">liegt hinter dir</span> · Umweg ${km(x.detourM)} km`;
        }
      } else if (moving && this.nearMode === 'here') {
        const b = TT.bearing(c, x);
        const diff = b == null ? 0 : Math.abs(((b - head + 540) % 360) - 180);
        x.driveM = x.d * R; x.behind = diff > 100; x.detourM = x.behind ? 2 * x.driveM : 0;
        x.where = x.behind ? `<span class="warn">hinter dir</span> · ${km(x.d)} km Luftlinie` : `in Fahrtrichtung · ${km(x.d)} km Luftlinie`;
      } else {
        x.driveM = x.d * R; x.detourM = 0; x.behind = false;
        x.where = `${km(x.d)} km Luftlinie`;
      }
      x.score = x.driveM + x.detourM;
    }
  }
  async addStop(c) {
    const target = +$('#nearTarget').value;
    if (this.active) {
      const soc = this.socAt(this.offM) ?? 50;
      this.stops.unshift({ c, target, arriveSoc: soc, min: 20, kWh: 0, cost: 0, alts: [], routeOff: 0 });
      await this.reroute(`${c.name} als nächster Ladestopp`);
      this.say(L(`Neuer Ladestopp: ${c.name}.`, `New charging stop: ${c.name}.`));
    } else if (this.app.dest) {
      addVia({ ...c, name: c.name }); toast('Als Zwischenziel eingefügt'); showView('plan'); planAgain();
    } else { window.open(gmaps(c, this.gps), '_blank'); }
  }
}
