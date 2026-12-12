// Mein Verbrauch: Fahrten und Ladevorgänge automatisch aus dem OBD erfassen
import { S, save, personalFactor, tariffOf, providerOf, allProviders, toDisplay, money, priceFor } from './store.js';
// Anbieter einer Ladung: gespeicherte Kennung zuerst, sonst aus dem Namen erraten
const provOf = x => (x.provider && x.provider !== 'other' && allProviders().find(p => p.id === x.provider)) || providerOf(x.name || '');
import { obd } from './obd.js';
import { consumptionAt, temperatureAt, chargersNear, chargersNearOCM, searchBlocked, dist } from './tomtom.js';
import { $, $$, esc, fmtNum, fmtTime, toast } from './util.js';
import { addTrip, addCharge, removeEntry, touch, normalize, meterKWh, LOSS } from './logbook.js';

// Texte in der App-Sprache
const TT_ = (de, en) => (S.uiLang === 'en' ? en : de);
const plural = (n, de1, deN, en1, enN) => `${n} ${S.uiLang === 'en' ? (n === 1 ? en1 : enN) : (n === 1 ? de1 : deN)}`;

export class Stats {
  constructor() {
    this.range = 'today'; this.trip = null; this.charge = null; this.stillSince = null;
    try { this.prevLast = JSON.parse(localStorage.getItem('g6rp.obdLast') || 'null'); } catch { this.prevLast = null; }   // Stand vom letzten Mal, bevor ihn neue Werte überschreiben
    // angefangene Fahrt / Ladung überstehen einen Neustart von App oder Browser (bis 30 min ohne Daten)
    try {
      const o = JSON.parse(localStorage.getItem('g6rp.open') || 'null');
      if (o && Date.now() - (o.at || 0) < 30 * 60000) {
        if (o.trip) { this.trip = { ...o.trip, gaps: true, lastPos: null }; this.lastData = o.at; }
        if (o.charge) { this.charge = { ...o.charge, gaps: true }; }
      } else if (o?.trip) {
        // länger als 30 min weg: angefangene Fahrt nicht verwerfen, sondern mit dem letzten bekannten Stand abschließen
        this.trip = { ...o.trip, gaps: true, lastPos: null }; setTimeout(() => this.endTrip('alt', o.at), 0);
      }
    } catch {}
    // letzter Stand vom Auto (Akku, Kilometerstand) – daraus werden nicht aufgezeichnete Fahrten ergänzt
    try { this.seen = JSON.parse(localStorage.getItem('g6rp.statSeen') || 'null'); } catch { this.seen = null; }
    if (!this.seen && this.prevLast?.odo != null && this.prevLast?.soc != null) this.seen = { ...this.prevLast };
    if (this.seen) this.gapFrom = this.seen;
    obd.addEventListener('connected', () => { if (this.seen) this.gapFrom = this.seen; });
    // Einträge mit id/Änderungszeit versehen, doppelte Ladungen zusammenlegen (auch Altbestand)
    try { if (normalize(S)) save(); } catch (e) { console.warn('normalize', e); }
    setTimeout(() => this.recalcGaps(), 0);
    obd.addEventListener('data', e => this.onData(e.detail));
    $$('#statRange button').forEach(b => b.onclick = () => { this.range = b.dataset.r; $$('#statRange button').forEach(x => x.classList.toggle('on', x === b)); this.render(); });
    $('#mDate').value = new Date().toISOString().slice(0, 10);
    $('#btnChCsv').onclick = () => this.exportCSV();
    $('#btnAddCharge').onclick = () => this.addCharge();
    $('#cCur').value = S.homeCur || 'RON';
    $('#btnAddTrip').onclick = () => this.addManual();
    // GPS-Strecke als Ersatz, falls der Kilometerstand fehlt
    navigator.geolocation?.watchPosition(p => {
      const q = { lat: p.coords.latitude, lon: p.coords.longitude };
      if (this.trip && p.coords.accuracy < 40) { if (this.trip.lastPos) this.trip.gpsM += dist(this.trip.lastPos, q); this.trip.lastPos = q; }
      this.pos = q;
    }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
  }
  onData(d) {
    const now = Date.now();
    // ---- Laden ----
    // Ladestatus nur mit den am G6 geprüften Werten (2 DC, 3 AC, 4 DC-HPC) – andere Werte während der Fahrt beendeten sonst die Fahrt als „Laden“
    const charging = [2, 3, 4].includes(d.chg) || (d.powerKW != null && d.powerKW < -3 && (d.speed ?? 0) < 1);
    // Datenlücke (Verbindung weg, App im Hintergrund): Verbrauch dann über den Akkustand statt über die aufsummierte Leistung
    if (this.lastData && now - this.lastData > 30000) { if (this.trip) this.trip.gaps = true; if (this.charge) this.charge.gaps = true; }
    // Nach einer Pause (Verbindung weg, App neu geladen) steht der Kilometerstand still → die Fahrt endete beim Halt.
    // Sonst bliebe sie offen, bis nach dem Weiterfahren 10 min Stillstand gemessen werden, und tauchte lange nicht in der Liste auf.
    if (this.trip && this.lastData && now - this.lastData > 8 * 60000 && d.odo != null && this.trip.odo1 != null && d.odo - this.trip.odo1 < 0.5) this.endTrip('Pause', this.lastData);
    this.lastData = now;
    // Lücke seit dem letzten Stand (App zu, OBD weg): erst mit frischem Kilometerstand auswerten
    if (this.seen && now - this.seen.t > 5 * 60000) this.gapFrom = this.seen;
    if (this.gapFrom && d.soc != null && d.odo != null) { const g = this.gapFrom; this.gapFrom = null; this.checkGap(g, d); }
    if (d.soc != null && d.odo != null) { this.seen = { soc: d.soc, odo: d.odo, t: now, pos: this.pos }; if (now - (this.seenT || 0) > 15000) { this.seenT = now; try { localStorage.setItem('g6rp.statSeen', JSON.stringify(this.seen)); } catch {} } }
    if (charging && !this.charge) {
      this.endTrip('Laden');
      this.charge = { start: now, socFrom: d.soc, kWhIn0: d.kWhIn || 0, pos: this.pos, maxKW: 0, batT0: d.batTMax };
    }
    if (this.charge) this.charge.maxKW = Math.max(this.charge.maxKW, -(d.powerKW || 0));
    // Ende erst nach 90 s ohne Laden (oder beim Losfahren) – ein Aussetzer beim Status/Bluetooth beendet sonst die Ladung mittendrin
    if (charging) this.notChgSince = null;
    else if (this.charge) {
      if (!this.notChgSince) this.notChgSince = now;
      if ((d.speed ?? 0) > 5 || now - this.notChgSince > 90000) { this.notChgSince = null; this.endCharge(d); }
    }
    // ---- Fahrt ----
    const v = d.speed ?? 0;
    if (!this.trip && v > 5 && !this.charge) {
      this.trip = { start: now, odo0: d.odo, soc0: d.soc, out0: d.kWhOut || 0, in0: d.kWhIn || 0, vSum: 0, vN: 0, gpsM: 0, lastPos: this.pos };
      temperatureAt(this.pos || { lat: 45, lon: 25 }).then(w => { if (this.trip && w) this.trip.temp = w.t; });
      $('#tripChip').classList.remove('hidden');
    }
    if (this.trip) {
      if (v > 2) { this.trip.vSum += v; this.trip.vN++; this.stillSince = null; }
      // Modellverbrauch über das echte Tempo aufsummieren (nicht aus dem Durchschnitt: der Luftwiderstand steigt mit v³,
      // ein Ø von 108 km/h aus Stadt + 130 km/h Autobahn ergäbe viel zu wenig – und damit einen zu hohen Faktor)
      const dt = Math.min(10, Math.max(0, (now - (this.trip.lastT || now)) / 1000)); this.trip.lastT = now;
      if (v > 2 && dt) { const ds = v * dt / 3600; this.trip.dAcc = (this.trip.dAcc || 0) + ds; this.trip.mAcc = (this.trip.mAcc || 0) + consumptionAt(v, this.trip.temp ?? 10, 1) * ds / 100; }
      else if (!this.stillSince) this.stillSince = now;
      Object.assign(this.trip, { odo1: d.odo ?? this.trip.odo1, soc1: d.soc, out1: d.kWhOut || 0, in1: d.kWhIn || 0, batT: d.batTMax });
      if (this.stillSince && now - this.stillSince > 10 * 60000) this.endTrip('Stillstand');
    }
    this.persist(now);
    if (now - (this.liveT || 0) > 15000) { this.liveT = now; this.refreshLive(); }
  }
  persist(now = Date.now(), force = false) {
    if (!force && now - (this.persistT || 0) < 15000) return;
    this.persistT = now;
    try {
      if (!this.trip && !this.charge) localStorage.removeItem('g6rp.open');
      else localStorage.setItem('g6rp.open', JSON.stringify({ at: now, trip: this.trip && { ...this.trip, lastPos: null }, charge: this.charge }));
    } catch {}
  }
  endTrip(why, endT = Date.now()) {
    const t = this.trip; this.trip = null; this.stillSince = null; this.persist(Date.now(), true);
    $('#tripChip').classList.add('hidden'); this.refreshLive();
    if (!t) return;
    const km = t.odo0 != null && t.odo1 != null && t.odo1 > t.odo0 ? t.odo1 - t.odo0 : t.gpsM / 1000;
    this.persist(Date.now(), true);
    if (km < 1) return;
    // Lückenlos aufgezeichnet → aufsummierte Leistung; sonst (oder wenn die Summe unplausibel ist) Akkustand Anfang/Ende
    const socKWh = t.soc0 != null && t.soc1 != null ? (t.soc0 - t.soc1) / 100 * S.vehicle.capacity : null;
    const intKWh = Math.max(0, (t.out1 - t.out0) - (t.in1 - t.in0));
    const kWh = !t.gaps && intKWh > 0 && (socKWh == null || socKWh < 1 || Math.abs(intKWh - socKWh) < Math.max(1.5, socKWh * 0.35)) ? intKWh : (socKWh ?? intKWh);
    const avg = t.vN ? t.vSum / t.vN : 50;
    const modelKWh = t.dAcc > 1 ? t.mAcc * km / t.dAcc : consumptionAt(Math.max(20, avg), t.temp ?? 15, 1) * km / 100;
    addTrip({ start: t.start, end: endT, km: +km.toFixed(1), kWh: +kWh.toFixed(2), avgSpeed: Math.round(avg), temp: t.temp ?? null, socFrom: t.soc0, socTo: t.soc1, modelKWh: +modelKWh.toFixed(2), auto: true, ...(t.dAcc > 1 ? { mInt: true } : {}) });
    save(); toast(`${TT_('Fahrt erfasst', 'Trip recorded')}: ${fmtNum(km)} km · ${fmtNum(kWh)} kWh`);
  }
  async endCharge(d) {
    const c = this.charge; this.charge = null; this.persist(Date.now(), true);
    if (!c) return;
    const socKWh = ((d.soc ?? c.socFrom) - c.socFrom) / 100 * S.vehicle.capacity;
    const kWh = c.gaps ? socKWh : Math.max((d.kWhIn || 0) - c.kWhIn0, socKWh);
    if (kWh < 0.5) return;
    const min = (Date.now() - c.start) / 60000;
    await this.saveCharge({ start: c.start, end: Date.now(), socFrom: c.socFrom, socTo: d.soc, kWh, maxKW: c.maxKW, pos: c.pos, min });
  }
  // Ladestation zum Ort finden: Zuhause (Adressbuch) → Ampwhere → Open Charge Map → TomTom (nur wenn Kontingent da)
  async findStation(pos, maxKW) {
    if (!pos) return { home: false, station: null };
    const home = (S.favorites || []).find(f => (f.kind === 'home' || /^(home|zuhause|acasă|acasa)$/i.test(f.name || '')) && dist(f, pos) < 150);
    if (home) return { home: true, station: null };
    const minKW = maxKW > 25 ? 40 : 3;
    let near = [];
    try { const A = await import('./ampwhere.js'); near = await A.ampNear(pos, 0.4, minKW); } catch {}
    if (!near.length) try { near = await chargersNearOCM(pos, 400, minKW); } catch {}
    if (!near.length && !searchBlocked()) try { near = await chargersNear(pos, 400, minKW); } catch {}
    return { home: false, station: near.sort((a, b) => dist(pos, a) - dist(pos, b))[0] || null };
  }
  // Preis einer Ladung: Zuhause → Haustarif, sonst Preis der Station (Ampwhere, offizielle Daten, eigener Preis) oder Anbieter-Tarif
  async priceCharge(x, home, station) {
    const prov = home ? { id: 'home', name: 'Zuhause' } : providerOf(station?.name || x.name || '', station?.brands);
    let t = home || ((x.maxKW || 0) < 22 && !station) ? { price: S.homePrice, cur: S.homeCur, block: 0, from: 0 } : tariffOf(prov.id);
    if (station && !home) {
      try { const A = await import('./ampwhere.js'); await A.attachAmp([station]); } catch {}
      station.prov = prov;
      const pr = priceFor(station, x.start);
      if (pr?.price) t = { price: pr.price, cur: pr.cur, block: pr.perSession != null ? 0 : t.block, from: t.from, perHour: pr.perHour || 0, perSession: pr.perSession || 0 };
    }
    const min = ((x.end || x.start) - x.start) / 60000, grid = meterKWh(x);
    const cost = grid * (t.price || 0) + (t.block && min > t.from ? (min - t.from) * t.block : 0) + (t.perHour || 0) * min / 60 + (t.perSession || 0);
    return { prov, cost: +cost.toFixed(2), cur: t.cur || 'EUR' };
  }
  // Ladung speichern: SOFORT (auch wenn das Netz hängt oder die App gleich zugeht), Ort/Preis danach ergänzen
  async saveCharge(c) {
    const kWh = c.kWh;
    const homeFav = c.pos && (S.favorites || []).find(f => (f.kind === 'home' || /^(home|zuhause|acasă|acasa)$/i.test(f.name || '')) && dist(f, c.pos) < 150);
    // Gleiche Ladung, nur zerstückelt (Verbindung weg, App neu gestartet): an die vorige anhängen statt neuer Eintrag
    const prev = S.charges[S.charges.length - 1];
    let x;
    if (prev && !c.guessed && !prev.manual && c.start - (prev.end || prev.start) < 20 * 60000 && c.start >= prev.start && (prev.lat == null || c.pos == null || dist({ lat: prev.lat, lon: prev.lon }, c.pos) < 300)) {
      const socFrom = prev.socFrom ?? c.socFrom, socTo = c.socTo ?? prev.socTo;
      const tot = Math.max(prev.kWh + kWh, socFrom != null && socTo != null ? (socTo - socFrom) / 100 * S.vehicle.capacity : 0);
      touch(prev); Object.assign(prev, { end: c.end, socTo, kWh: +tot.toFixed(2), maxKW: Math.max(prev.maxKW || 0, Math.round(c.maxKW || 0)) });
      x = prev; toast(`${TT_('Ladevorgang ergänzt', 'Charging session extended')}: ${fmtNum(tot)} kWh${prev.name ? ' · ' + prev.name : ''}`);
    } else {
      x = addCharge({ start: c.start, end: c.end, socFrom: c.socFrom, socTo: c.socTo, kWh: +kWh.toFixed(2), maxKW: Math.round(c.maxKW || 0), provider: homeFav ? 'home' : 'other', name: homeFav ? 'Zuhause' : '', lat: c.pos?.lat, lon: c.pos?.lon, cost: 0, cur: 'EUR', home: !!homeFav, ...(c.guessed ? { guessed: true } : {}) });
      toast(`${TT_('Ladevorgang erfasst', 'Charging session recorded')}: ${fmtNum(kWh)} kWh${homeFav ? ' · ' + TT_('Zuhause', 'Home') : ''}${c.guessed ? TT_(' (nachträglich erkannt)', ' (detected afterwards)') : ''}`);
    }
    this.recalcGaps(); save(); this.render();
    if (!x || x.manual || x.edited) return;
    // Ort und Preis nachtragen (kann bei schlechtem Netz dauern)
    const id = x.id;
    const { home, station } = homeFav ? { home: true, station: null } : await this.findStation(c.pos, x.maxKW);
    const y = S.charges.find(e => e.id === id); if (!y || y.manual || y.edited) return;
    const pr = await this.priceCharge(y, home, station);
    touch(y); Object.assign(y, { provider: home ? 'home' : pr.prov.id, name: home ? 'Zuhause' : station?.name || y.name || '', home, cost: pr.cost, cur: pr.cur });
    save(); this.render();
  }
  // Geladen, während die App zu war: Akku höher als beim letzten Mal, Kilometerstand gleich → Ladevorgang nachtragen
  // Zwischen zwei Aufzeichnungen ist etwas passiert, das die App nicht mitbekommen hat (App zu, OBD getrennt):
  // gefahren → Fahrt aus dem Kilometerstand ergänzen; nur geladen → Ladevorgang aus dem Akkustand ergänzen.
  async checkGap(last, d) {
    if (!last || last.soc == null || d.soc == null || Date.now() - last.t > 14 * 86400000) return;
    const dOdo = last.odo != null && d.odo != null ? d.odo - last.odo : null, dSoc = d.soc - last.soc;
    if (dOdo != null && dOdo >= 2 && dOdo < 3000 && !this.trip) {
      const temp = null, avg = 70;
      addTrip({ start: last.t, end: Date.now(), km: dOdo, kWh: 0, avgSpeed: avg, temp, socFrom: last.soc, socTo: d.soc, modelKWh: +(consumptionAt(avg, 10, 1) * dOdo / 100).toFixed(2), auto: true, gap: true });
      // Akku ist trotz Fahrt gestiegen → dazwischen wurde geladen. Ladung schätzen (Akku-Plus + üblicher Verbrauch der Strecke);
      // ist sie schon erfasst (live oder von Hand), legt das Zusammenführen die Einträge zusammen.
      if (dSoc >= 3 && !S.charges.some(c => (c.end || c.start) > last.t && c.start < Date.now())) {
        const ref = S.trips.filter(t => !t.gap && !t.incomplete && t.kWh > 0 && t.km >= 10).slice(-10);
        const per = ref.length ? ref.reduce((a, t) => a + t.kWh, 0) / ref.reduce((a, t) => a + t.km, 0) : 0.2;
        const kWh = dSoc / 100 * S.vehicle.capacity + per * dOdo;
        await this.saveCharge({ start: last.t, end: Date.now(), socFrom: null, socTo: d.soc, kWh, maxKW: 0, pos: this.pos, guessed: true });
      }
      this.recalcGaps(true);
      toast(TT_(`Nicht aufgezeichnete Fahrt ergänzt: ${fmtNum(dOdo, 0)} km (Kilometerstand)`, `Unrecorded trip added: ${fmtNum(dOdo, 0)} km (odometer)`));
      return;
    }
    if ((dOdo == null || Math.abs(dOdo) <= 1) && dSoc >= 3) {
      if (S.charges.some(x => x.end > last.t - 60000)) return;               // schon erfasst (live)
      const kWh = dSoc / 100 * S.vehicle.capacity, hours = Math.max(0.1, (Date.now() - last.t) / 3600000);
      await this.saveCharge({ start: last.t, end: Date.now(), socFrom: last.soc, socTo: d.soc, kWh, maxKW: kWh / hours > 25 ? 50 : 11, pos: last.pos || this.pos, min: hours * 60, guessed: true });
    }
  }
  // Ergänzte Fahrten: Verbrauch = Akku-Differenz + alles, was dazwischen geladen wurde (auch später von Hand eingetragen).
  // Unplausibel (fehlender Ladevorgang) → ohne kWh, zählt dann nur bei den Kilometern.
  recalcGaps(force = false) {
    const cap = S.vehicle.capacity; let ch = false;
    for (const t of S.trips) {
      if (!t.gap || t.socFrom == null || t.socTo == null) continue;
      // alle Ladungen, die in die Lücke fallen oder hineinragen (die Lücke beginnt oft mitten in einer Ladung)
      const inKWh = S.charges.filter(c => (c.end || c.start) > t.start && c.start <= t.end).reduce((a, c) => a + (c.kWh || 0), 0);
      const e = (t.socFrom - t.socTo) / 100 * cap + inKWh, per = e / t.km * 100;
      const ok = per >= 10 && per <= 45, kWh = ok ? +e.toFixed(2) : 0;
      const est = S.charges.some(c => c.guessed && !c.manual && !c.edited && (c.end || c.start) > t.start && c.start <= t.end);
      if (t.kWh !== kWh || !!t.incomplete === ok || !!t.est !== est) { touch(t); t.kWh = kWh; t.incomplete = !ok; t.est = est; t.chargedIn = +inKWh.toFixed(1); ch = true; }
    }
    if (ch || force) save();
    return ch;
  }
  addManual() {
    const km = +$('#mKm').value, kWh = +$('#mKWh').value;
    if (!km || !kWh) return toast('Strecke und kWh eintragen.');
    const avg = +$('#mSpeed').value || 70, temp = $('#mTemp').value === '' ? 15 : +$('#mTemp').value;
    const t0 = new Date($('#mDate').value + 'T12:00').getTime();
    addTrip({ start: t0, end: t0, km, kWh, avgSpeed: avg, temp, modelKWh: +(consumptionAt(avg, temp, 1) * km / 100).toFixed(2), note: $('#mNote').value, auto: false });
    save(); ['#mKm', '#mKWh', '#mSpeed', '#mTemp', '#mNote'].forEach(s => $(s).value = ''); toast('Fahrt gespeichert'); this.render();
  }
  bounds() {
    const d = new Date(); d.setHours(0, 0, 0, 0); const day = 86400000, t = d.getTime();
    const en = S.uiLang === 'en', loc = en ? 'en-GB' : 'de-DE';
    switch (this.range) {
      case 'today': return [t, t + day, d.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })];
      case 'yesterday': return [t - day, t, new Date(t - day).toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })];
      case 'week': { const w = (d.getDay() + 6) % 7; return [t - w * day, t + day, en ? 'this week' : 'diese Woche']; }
      case 'month': return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), t + day, d.toLocaleDateString(loc, { month: 'long', year: 'numeric' })];
      case 'year': return [new Date(d.getFullYear(), 0, 1).getTime(), t + day, String(d.getFullYear())];
      default: return [0, Infinity, en ? 'all time' : 'gesamt'];
    }
  }
  render() {
    const [a, b, label] = this.bounds();
    const trips = S.trips.filter(x => x.start >= a && x.start < b), ch = S.charges.filter(x => x.start >= a && x.start < b);
    const km = trips.reduce((s, x) => s + x.km, 0), kWh = trips.reduce((s, x) => s + x.kWh, 0);
    const kmE = trips.filter(x => x.kWh > 0).reduce((s, x) => s + x.km, 0);   // Ø-Verbrauch nur über Fahrten mit bekannter Energie
    const chKWh = ch.reduce((s, x) => s + x.kWh, 0), cost = ch.reduce((s, x) => s + toDisplay(x.cost || 0, x.cur || 'EUR'), 0);
    const avgCt = chKWh ? cost / chKWh : toDisplay(tariffOf('other').price || 0, tariffOf('other').cur || 'EUR');
    $('#statLabel').textContent = label;
    const tile = (l, v, sub) => `<div class="stat"><div class="lbl">${l}</div><div class="v">${v}</div><div class="small muted">${sub}</div></div>`;
    $('#statTiles').innerHTML = tile(TT_('Strecke', 'Distance'), fmtNum(km, 0) + ' km', plural(trips.length, 'Fahrt', 'Fahrten', 'trip', 'trips')) + tile(TT_('Verbraucht', 'Used'), fmtNum(kWh) + ' kWh', TT_('aus dem Akku', 'from the battery')) +
      tile(TT_('Ø Verbrauch', 'Ø consumption'), kmE ? fmtNum(kWh / kmE * 100) : '–', 'kWh/100 km') + tile(TT_('Geladen', 'Charged'), fmtNum(chKWh) + ' kWh', plural(ch.length, 'Ladevorgang', 'Ladevorgänge', 'session', 'sessions')) +
      tile(TT_('Ladekosten', 'Charging cost'), money(cost), ch.length ? TT_('erfasst', 'recorded') : TT_('keine erfasst', 'none recorded')) + tile(TT_('Fahrstrom', 'Driving energy'), money(kWh * avgCt), TT_('zum Ø-Ladepreis', 'at avg. charging price')) +
      tile(TT_('Ø Tempo', 'Ø speed'), trips.length ? Math.round(trips.reduce((s, x) => s + x.avgSpeed * x.km, 0) / (km || 1)) + ' km/h' : '–', TT_('gewichtet', 'weighted')) +
      tile(TT_('Ø Temperatur', 'Ø temperature'), trips.filter(x => x.temp != null).length ? fmtNum(trips.filter(x => x.temp != null).reduce((s, x) => s + x.temp, 0) / trips.filter(x => x.temp != null).length, 0) + ' °C' : '–', TT_('außen', 'outside'));
    const f = personalFactor(), n = S.trips.filter(x => !x.gap && !x.incomplete && x.modelKWh > 0.5 && x.kWh > 0.3 && x.km >= 10).length;
    $('#factorBox').innerHTML = n ? `<div style="font-size:40px;font-weight:800">${fmtNum(f, 2)}</div><div class="small">${TT_(`aus ${n} Fahrt${n === 1 ? '' : 'en'} · du brauchst ${f >= 1 ? fmtNum((f - 1) * 100, 0) + ' % mehr' : fmtNum((1 - f) * 100, 0) + ' % weniger'} als das Modell`, `from ${n} trip${n === 1 ? '' : 's'} · you need ${f >= 1 ? fmtNum((f - 1) * 100, 0) + ' % more' : fmtNum((1 - f) * 100, 0) + ' % less'} than the model`)}</div>` : `<div>${TT_('— Noch keine Fahrten. Das Modell rechnet mit Faktor 1,00.', '— No trips yet. The model uses factor 1.00.')}</div>`;
    const tl2 = S.trips.slice().reverse().slice(0, 80);
    $('#tripList').innerHTML = this.liveRow() + tl2.map(x => `<div class="item" data-tid="${esc(x.id)}"><span class="cdot" style="background:${x.auto ? '#3e6ae1' : '#8a9099'}"></span><div><b>${new Date(x.start).toLocaleDateString(S.uiLang === 'en' ? 'en-GB' : 'de-DE')} ${x.auto ? fmtTime(x.start) + '–' + fmtTime(x.end) : ''}</b> · ${fmtNum(x.km)} km · ${x.incomplete ? `<span class="warn">${TT_('Energie unbekannt – Ladevorgang dazwischen fehlt?', 'energy unknown – charge in between missing?')}</span>` : `${fmtNum(x.kWh)} kWh · <b>${fmtNum(x.kWh / x.km * 100)} kWh/100</b>`}${x.gap ? ` <span class="small muted">(${TT_('ergänzt aus Kilometerstand', 'added from odometer')}${x.est ? TT_(', Verbrauch geschätzt – Ladung dazwischen bitte von Hand eintragen', ', consumption estimated – please add the charge in between') : ''})</span>` : ''}${x.edited ? ` <span class="small muted">(${TT_('korrigiert', 'corrected')})</span>` : ''}<div class="small muted">Ø ${x.avgSpeed} km/h${x.temp != null ? ' · ' + Math.round(x.temp) + ' °C' : ''}${x.socFrom != null ? ` · ${Math.round(x.socFrom)} → ${Math.round(x.socTo)} %` : ''} · ${TT_('Modell', 'model')} ${fmtNum(x.modelKWh)} kWh${x.note ? ' · ' + esc(x.note) : ''}</div></div><div class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn" data-ted aria-label="${TT_('Bearbeiten', 'Edit')}">✎</button><button class="btn" data-tdel aria-label="${TT_('Löschen', 'Delete')}">✕</button></div></div>`).join('') || `<div class="small muted">${TT_('Noch keine Fahrten.', 'No trips yet.')}</div>`;
    $$('#tripList [data-tdel]').forEach(b => b.onclick = () => this.sureDelete(b, 't', b.closest('[data-tid]').dataset.tid));
    $$('#tripList [data-ted]').forEach(b => b.onclick = () => {
      const row = b.closest('[data-tid]'), x = S.trips.find(t => t.id === row.dataset.tid); if (!x) return;
      row.innerHTML = `<span></span><div class="grid3"><div><label>km</label><input data-f="km" type="number" step="0.1" value="${x.km}"></div><div><label>${TT_('kWh aus dem Akku', 'kWh from battery')}</label><input data-f="kWh" type="number" step="0.1" value="${x.kWh}"></div><div><label>Ø km/h</label><input data-f="avg" type="number" step="1" value="${x.avgSpeed}"></div><div style="grid-column:span 3"><label>${TT_('Notiz', 'Note')}</label><input data-f="note" value="${esc(x.note || '')}"></div></div><div class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn primary">${TT_('Speichern', 'Save')}</button><button class="btn" data-x>${TT_('Abbrechen', 'Cancel')}</button></div>`;
      row.querySelector('[data-x]').onclick = () => this.render();
      row.querySelector('.btn.primary').onclick = () => {
        const g = f => row.querySelector(`[data-f=${f}]`).value;
        const km = +g('km'), kWh = +g('kWh'), avg = +g('avg');
        if (!(km > 0)) return toast(TT_('Strecke eintragen.', 'Enter a distance.'));
        touch(x); Object.assign(x, { km, kWh: kWh >= 0 ? kWh : x.kWh, avgSpeed: avg > 0 ? avg : x.avgSpeed, note: g('note').slice(0, 120), edited: true, incomplete: !(kWh > 0) && x.incomplete, gap: kWh > 0 ? false : x.gap });
        x.modelKWh = +(consumptionAt(Math.max(20, x.avgSpeed), x.temp ?? 15, 1) * km / 100).toFixed(2);
        save(); this.render();
      };
    });
    this.renderCharges(ch, label);
  }
  // laufende Fahrt oben in der Liste – sie wird erst beim Halt gespeichert, soll aber sofort sichtbar sein
  liveRow() {
    const t = this.trip; if (!t) return '';
    const km = t.odo0 != null && t.odo1 != null && t.odo1 > t.odo0 ? t.odo1 - t.odo0 : (t.gpsM || 0) / 1000;
    const kWh = t.soc0 != null && t.soc1 != null ? Math.max(0, (t.soc0 - t.soc1) / 100 * S.vehicle.capacity) : null;
    return `<div class="item" id="tripLive"><span class="cdot" style="background:#29a35a"></span><div><b>${TT_('Läuft', 'In progress')} · ${TT_('seit', 'since')} ${fmtTime(t.start)}</b> · ${fmtNum(km)} km${kWh != null && km >= 1 ? ` · ${fmtNum(kWh)} kWh · <b>${fmtNum(kWh / km * 100)} kWh/100</b>` : ''}<div class="small muted">${TT_('Wird beim Halt gespeichert (10 min Stillstand oder Pause der Verbindung).', 'Saved when you stop (10 min standstill or connection pause).')}</div></div></div>`;
  }
  refreshLive() {
    const el = $('#tripLive'), list = $('#tripList'); if (!list) return;
    const h = this.liveRow();
    if (el) { if (h) el.outerHTML = h; else el.remove(); } else if (h) list.insertAdjacentHTML('afterbegin', h);
  }
  // Löschen mit zweitem Tipp (Systemdialoge wie confirm() blockiert der Auto-Browser)
  sureDelete(b, kind, id) {
    if (!b.dataset.sure) {
      b.dataset.sure = '1'; b.textContent = TT_('Löschen?', 'Delete?'); b.classList.add('end');
      setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '✕'; b.classList.remove('end'); } }, 3000); return;
    }
    if (removeEntry(kind, id)) { if (kind === 'c') this.recalcGaps(); toast(TT_('Gelöscht', 'Deleted')); }
    this.render();
  }
  // ---------- Ladebuch ----------
  // DC oder AC: gemessene Höchstleistung, sonst Ø-Leistung aus Menge und Dauer (Hand-Einträge haben oft keine kW-Angabe;
  // eine nachträglich erkannte Ladung schätzt die Leistung grob – liegt der Durchschnitt darüber, war sie falsch)
  chargeKind(x) {
    if (x.home || x.provider === 'home') return 'home';
    const min = ((x.end || x.start) - x.start) / 60000, avg = min >= 10 ? meterKWh(x) / (min / 60) : 0;
    return Math.max(x.maxKW || 0, avg) > 25 ? 'dc' : 'ac';
  }
  renderCharges(ch, label) {
    const en = S.uiLang === 'en', T = (de, e) => (en ? e : de);
    const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
    const kWh = sum(ch, x => x.kWh), grid = sum(ch, meterKWh), cost = sum(ch, x => toDisplay(x.cost || 0, x.cur || 'EUR'));
    const by = k => ch.filter(x => this.chargeKind(x) === k);
    const tile = (l, v, s) => `<div class="stat"><div class="lbl">${l}</div><div class="v">${v}</div><div class="small muted">${s}</div></div>`;
    $('#chLabel').textContent = label + ' · ' + T('Zeitraum oben wählen', 'choose the period above');
    $('#chSum').innerHTML = tile(T('Geladen', 'Charged'), fmtNum(kWh) + ' kWh', plural(ch.length, 'Ladevorgang', 'Ladevorgänge', 'session', 'sessions')) + tile(T('Kosten', 'Cost'), money(cost), grid ? money(cost / grid) + '/kWh' : '–')
      + ['dc', 'ac', 'home'].map(k => { const a = by(k), kw = sum(a, x => x.kWh), gw = sum(a, meterKWh), c = sum(a, x => toDisplay(x.cost || 0, x.cur || 'EUR')); return tile({ dc: T('Schnelllader', 'DC fast'), ac: 'AC', home: T('Zuhause', 'Home') }[k], fmtNum(kw) + ' kWh', a.length ? money(c) + (gw ? ' · ' + money(c / gw) + '/kWh' : '') : '–'); }).join('');
    const prov = {}; ch.forEach(x => { const pv = provOf(x), n = x.home || x.provider === 'home' ? T('Zuhause', 'Home') : pv.id === 'other' ? T('Andere', 'Other') : pv.name; prov[n] = prov[n] || { n: 0, kWh: 0, c: 0 }; prov[n].n++; prov[n].kWh += x.kWh; prov[n].c += toDisplay(x.cost || 0, x.cur || 'EUR'); });
    $('#chProv').innerHTML = Object.entries(prov).sort((a, b) => b[1].c - a[1].c).map(([n, v]) => `<span class="pchip" style="cursor:default">${esc(n)}: ${v.n}× · ${fmtNum(v.kWh, 0)} kWh · ${money(v.c)}</span>`).join(' ');
    const list = ch.slice().reverse().slice(0, 100);
    $('#chargeList').innerHTML = list.map(x => { return `<div class="item" data-cid="${esc(x.id)}"><span class="cdot" style="background:${x.home || x.provider === 'home' ? '#46c389' : provOf(x).color}"></span><div><b>${new Date(x.start).toLocaleDateString(en ? 'en-GB' : 'de-DE')} ${fmtTime(x.start)}</b> · ${fmtNum(x.kWh)} kWh <span class="muted small" title="${T('Im Akku angekommen; die Säule zählt die Ladeverluste mit', 'Into the battery; the charger also counts charging losses')}">(${T('Säule', 'charger')} ${x.meter != null ? '' : '≈ '}${fmtNum(meterKWh(x))})</span> · <b>${money(x.cost, x.cur || 'EUR')}</b>${meterKWh(x) ? ` <span class="muted small">(${money(x.cost / meterKWh(x), x.cur || 'EUR')}/kWh)</span>` : ''}
      <div class="small muted">${esc(x.name || (x.home ? T('Zuhause', 'Home') : provOf(x).name) || '–')} · ${x.socFrom != null ? Math.round(x.socFrom) + ' → ' + Math.round(x.socTo) + ' % · ' : ''}${x.maxKW ? 'max ' + x.maxKW + ' kW · ' : ''}${Math.round((x.end - x.start) / 60000)} min${x.guessed ? ' · ' + T('nachträglich erkannt', 'detected afterwards') : ''}${x.manual ? ' · ' + T('von Hand', 'manual') : ''}${x.mergedIds?.length ? ' · ' + T(`aus ${x.mergedIds.length + 1} Einträgen zusammengeführt`, `merged from ${x.mergedIds.length + 1} entries`) : ''}</div></div>
      <div class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn" data-ced aria-label="${T('Bearbeiten', 'Edit')}">✎</button><button class="btn" data-cdel aria-label="${T('Löschen', 'Delete')}">✕</button></div></div>`; }).join('')
      || `<div class="small muted">${T('Keine Ladevorgänge in diesem Zeitraum. Sie werden automatisch erkannt, wenn der OBD-Adapter verbunden ist – auch nachträglich, wenn du bei geschlossener App geladen hast.', 'No charging sessions in this period. They are detected automatically when the OBD adapter is connected – also afterwards if you charged with the app closed.')}</div>`;
    $$('#chargeList [data-cdel]').forEach(b => b.onclick = () => this.sureDelete(b, 'c', b.closest('[data-cid]').dataset.cid));
    $$('#chargeList [data-ced]').forEach(b => b.onclick = () => {
      const row = b.closest('[data-cid]'), x = S.charges.find(c => c.id === row.dataset.cid); if (!x) return;
      row.innerHTML = `<span></span><div class="grid3"><div><label>${T('kWh laut Säule', 'kWh per charger')}</label><input data-f="kWh" type="number" step="0.01" value="${+meterKWh(x).toFixed(2)}"></div><div><label>${T('Kosten', 'Cost')}</label><input data-f="cost" type="number" step="0.01" value="${x.cost}"></div><div><label>${T('Währung', 'Currency')}</label><select data-f="cur"><option ${x.cur === 'RON' ? 'selected' : ''}>RON</option><option ${x.cur === 'EUR' ? 'selected' : ''}>EUR</option></select></div><div style="grid-column:span 3"><label>${T('Ort / Station', 'Place / station')}</label><input data-f="name" value="${esc(x.name || '')}"></div></div><button class="btn primary">${T('Speichern', 'Save')}</button>`;
      row.querySelector('.btn.primary').onclick = () => {
        const g = f => row.querySelector(`[data-f=${f}]`).value;
        const m = +g('kWh'); touch(x);
        if (m > 0 && Math.abs(m - meterKWh(x)) > 0.005) { x.meter = m; x.kWh = +(m / LOSS()).toFixed(2); }
        Object.assign(x, { cost: +g('cost') || 0, cur: g('cur'), name: g('name').slice(0, 80), edited: true });
        if (/^(zuhause|home|acasă|acasa)$/i.test(x.name)) { x.home = true; x.provider = 'home'; }
        this.recalcGaps(); save(); this.render();
      };
    });
  }
  // CSV für die Buchhaltung (Semikolon, deutsches Excel)
  exportCSV() {
    const [a, b, label] = this.bounds();
    const ch = S.charges.filter(x => x.start >= a && x.start < b);
    const num = v => String(+(+v).toFixed(2)).replace('.', ',');
    const rows = [['Datum', 'Beginn', 'Ende', 'Ort/Station', 'Anbieter', 'Art', 'kWh im Akku', 'kWh laut Säule', 'Kosten', 'Währung', 'Preis/kWh', 'SOC von', 'SOC bis', 'max kW', 'Breite', 'Länge']].concat(ch.map(x => [new Date(x.start).toLocaleDateString('de-DE'), fmtTime(x.start), fmtTime(x.end), x.name || '', x.home || x.provider === 'home' ? 'Zuhause' : provOf(x).name, { dc: 'DC', ac: 'AC', home: 'Zuhause' }[this.chargeKind(x)], num(x.kWh), num(meterKWh(x)), num(x.cost || 0), x.cur || 'EUR', meterKWh(x) ? num((x.cost || 0) / meterKWh(x)) : '', x.socFrom ?? '', x.socTo ?? '', x.maxKW || '', x.lat ?? '', x.lon ?? '']));
    const csv = '\ufeff' + rows.map(r => r.map(c => /[;"\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(';')).join('\r\n');
    const el = document.createElement('a'); el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    el.download = `Ladebuch ${label}.csv`.replace(/[^\w .-]+/g, '_'); document.body.appendChild(el); el.click(); setTimeout(() => { URL.revokeObjectURL(el.href); el.remove(); }, 1000);
  }
  addCharge() {
    const kWh = +$('#cKWh').value; if (!kWh) return toast('kWh eintragen.');
    const t0 = $('#cDate').value ? new Date($('#cDate').value).getTime() : Date.now(), name = $('#cName').value.trim();
    const home = /^(zuhause|home|acasă|acasa)$/i.test(name);
    addCharge({ start: t0, end: t0, meter: kWh, kWh: +(kWh / LOSS()).toFixed(2), cost: +$('#cCost').value || 0, cur: $('#cCur').value, name, provider: home ? 'home' : providerOf(name).id, maxKW: +$('#cKW').value || 0, home, manual: true });
    this.recalcGaps(); save();
    ['#cKWh', '#cCost', '#cName', '#cKW'].forEach(s => $(s).value = ''); toast('Ladevorgang gespeichert'); this.render();
  }
}
