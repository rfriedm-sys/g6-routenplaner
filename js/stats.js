// Mein Verbrauch: Fahrten und Ladevorgänge automatisch aus dem OBD erfassen
import { S, save, personalFactor, tariffOf, providerOf, toDisplay, money, priceFor } from './store.js';
import { obd } from './obd.js';
import { consumptionAt, temperatureAt, chargersNear, dist } from './tomtom.js';
import { $, $$, esc, fmtNum, fmtTime, toast } from './util.js';

export class Stats {
  constructor() {
    this.range = 'today'; this.trip = null; this.charge = null; this.stillSince = null;
    obd.addEventListener('data', e => this.onData(e.detail));
    $$('#statRange button').forEach(b => b.onclick = () => { this.range = b.dataset.r; $$('#statRange button').forEach(x => x.classList.toggle('on', x === b)); this.render(); });
    $('#mDate').value = new Date().toISOString().slice(0, 10);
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
    const charging = (d.chg ?? 0) !== 0 || (d.powerKW != null && d.powerKW < -3 && (d.speed ?? 0) < 1);
    if (charging && !this.charge) {
      this.endTrip('Laden');
      this.charge = { start: now, socFrom: d.soc, kWhIn0: d.kWhIn || 0, pos: this.pos, maxKW: 0 };
    }
    if (this.charge) this.charge.maxKW = Math.max(this.charge.maxKW, -(d.powerKW || 0));
    if (!charging && this.charge && (d.speed ?? 0) >= 0) this.endCharge(d);
    // ---- Fahrt ----
    const v = d.speed ?? 0;
    if (!this.trip && v > 5 && !this.charge) {
      this.trip = { start: now, odo0: d.odo, soc0: d.soc, out0: d.kWhOut || 0, in0: d.kWhIn || 0, vSum: 0, vN: 0, gpsM: 0, lastPos: this.pos };
      temperatureAt(this.pos || { lat: 45, lon: 25 }).then(w => { if (this.trip && w) this.trip.temp = w.t; });
      $('#tripChip').classList.remove('hidden');
    }
    if (this.trip) {
      if (v > 2) { this.trip.vSum += v; this.trip.vN++; this.stillSince = null; }
      else if (!this.stillSince) this.stillSince = now;
      Object.assign(this.trip, { odo1: d.odo ?? this.trip.odo1, soc1: d.soc, out1: d.kWhOut || 0, in1: d.kWhIn || 0, batT: d.batTMax });
      if (this.stillSince && now - this.stillSince > 5 * 60000) this.endTrip('Stillstand');
    }
  }
  endTrip() {
    const t = this.trip; this.trip = null; this.stillSince = null;
    $('#tripChip').classList.add('hidden');
    if (!t) return;
    const km = t.odo0 != null && t.odo1 != null && t.odo1 > t.odo0 ? t.odo1 - t.odo0 : t.gpsM / 1000;
    if (km < 1) return;
    const kWh = Math.max(0, (t.out1 - t.out0) - (t.in1 - t.in0)) || ((t.soc0 - t.soc1) / 100 * S.vehicle.capacity);
    const avg = t.vN ? t.vSum / t.vN : 50;
    const modelKWh = consumptionAt(Math.max(20, avg), t.temp ?? 15, 1) * km / 100;
    S.trips.push({ start: t.start, end: Date.now(), km: +km.toFixed(1), kWh: +kWh.toFixed(2), avgSpeed: Math.round(avg), temp: t.temp ?? null, socFrom: t.soc0, socTo: t.soc1, modelKWh: +modelKWh.toFixed(2), auto: true });
    save(); toast(`Fahrt erfasst: ${fmtNum(km)} km · ${fmtNum(kWh)} kWh`);
  }
  async endCharge(d) {
    const c = this.charge; this.charge = null;
    if (!c) return;
    const kWh = Math.max((d.kWhIn || 0) - c.kWhIn0, ((d.soc ?? c.socFrom) - c.socFrom) / 100 * S.vehicle.capacity);
    if (kWh < 0.5) return;
    let prov = providerOf(''), name = '', station = null;
    if (c.pos) {
      try {
        const near = await chargersNear(c.pos, 400, c.maxKW > 25 ? 40 : 3);
        const best = near.sort((a, b) => dist(c.pos, a) - dist(c.pos, b))[0];
        if (best) { prov = providerOf(best.name, best.brands); name = best.name; station = best; }
      } catch {}
    }
    const min = (Date.now() - c.start) / 60000;
    let t = c.maxKW < 22 && prov.id === 'other' ? { price: S.homePrice, cur: S.homeCur, block: 0, from: 0 } : tariffOf(prov.id);
    // Preis der Station selbst (Ampwhere live, offizielle Daten, eigener Stationspreis) – sonst Anbieter-Tarif
    if (station) {
      try { const A = await import('./ampwhere.js'); await A.attachAmp([station]); } catch {}
      station.prov = prov;
      const pr = priceFor(station, c.start);
      if (pr?.price) t = { price: pr.price, cur: pr.cur, block: pr.perSession != null ? 0 : t.block, from: t.from, perHour: pr.perHour || 0, perSession: pr.perSession || 0 };
    }
    const grid = kWh * (1 + (S.lossPct || 0) / 100);
    const cost = grid * (t.price || 0) + (t.block && min > t.from ? (min - t.from) * t.block : 0) + (t.perHour || 0) * min / 60 + (t.perSession || 0);
    S.charges.push({ start: c.start, end: Date.now(), socFrom: c.socFrom, socTo: d.soc, kWh: +kWh.toFixed(2), maxKW: Math.round(c.maxKW), provider: prov.id, name, lat: c.pos?.lat, lon: c.pos?.lon, cost: +cost.toFixed(2), cur: t.cur || 'EUR' });
    save(); toast(`Ladevorgang erfasst: ${fmtNum(kWh)} kWh${name ? ' · ' + name : ''}`);
  }
  addManual() {
    const km = +$('#mKm').value, kWh = +$('#mKWh').value;
    if (!km || !kWh) return toast('Strecke und kWh eintragen.');
    const avg = +$('#mSpeed').value || 70, temp = $('#mTemp').value === '' ? 15 : +$('#mTemp').value;
    const t0 = new Date($('#mDate').value + 'T12:00').getTime();
    S.trips.push({ start: t0, end: t0, km, kWh, avgSpeed: avg, temp, modelKWh: +(consumptionAt(avg, temp, 1) * km / 100).toFixed(2), note: $('#mNote').value, auto: false });
    save(); ['#mKm', '#mKWh', '#mSpeed', '#mTemp', '#mNote'].forEach(s => $(s).value = ''); toast('Fahrt gespeichert'); this.render();
  }
  bounds() {
    const d = new Date(); d.setHours(0, 0, 0, 0); const day = 86400000, t = d.getTime();
    switch (this.range) {
      case 'today': return [t, t + day, d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })];
      case 'yesterday': return [t - day, t, new Date(t - day).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })];
      case 'week': { const w = (d.getDay() + 6) % 7; return [t - w * day, t + day, 'diese Woche']; }
      case 'month': return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), t + day, d.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })];
      case 'year': return [new Date(d.getFullYear(), 0, 1).getTime(), t + day, String(d.getFullYear())];
      default: return [0, Infinity, 'gesamt'];
    }
  }
  render() {
    const [a, b, label] = this.bounds();
    const trips = S.trips.filter(x => x.start >= a && x.start < b), ch = S.charges.filter(x => x.start >= a && x.start < b);
    const km = trips.reduce((s, x) => s + x.km, 0), kWh = trips.reduce((s, x) => s + x.kWh, 0);
    const chKWh = ch.reduce((s, x) => s + x.kWh, 0), cost = ch.reduce((s, x) => s + toDisplay(x.cost || 0, x.cur || 'EUR'), 0);
    const avgCt = chKWh ? cost / chKWh : toDisplay(tariffOf('other').price || 0, tariffOf('other').cur || 'EUR');
    $('#statLabel').textContent = label;
    const tile = (l, v, sub) => `<div class="stat"><div class="lbl">${l}</div><div class="v">${v}</div><div class="small muted">${sub}</div></div>`;
    $('#statTiles').innerHTML = tile('Strecke', fmtNum(km, 0) + ' km', trips.length + ' Fahrten') + tile('Verbraucht', fmtNum(kWh) + ' kWh', 'aus dem Akku') +
      tile('Ø Verbrauch', km ? fmtNum(kWh / km * 100) : '–', 'kWh/100 km') + tile('Geladen', fmtNum(chKWh) + ' kWh', ch.length + ' Ladevorgänge') +
      tile('Ladekosten', money(cost), ch.length ? 'erfasst' : 'keine erfasst') + tile('Fahrstrom', money(kWh * avgCt), 'zum Ø-Ladepreis') +
      tile('Ø Tempo', trips.length ? Math.round(trips.reduce((s, x) => s + x.avgSpeed * x.km, 0) / (km || 1)) + ' km/h' : '–', 'gewichtet') +
      tile('Ø Temperatur', trips.filter(x => x.temp != null).length ? fmtNum(trips.filter(x => x.temp != null).reduce((s, x) => s + x.temp, 0) / trips.filter(x => x.temp != null).length, 0) + ' °C' : '–', 'außen');
    const f = personalFactor(), n = S.trips.filter(x => x.modelKWh > 0.5).length;
    $('#factorBox').innerHTML = n ? `<div style="font-size:40px;font-weight:800">${fmtNum(f, 2)}</div><div class="small">aus ${n} Fahrten · du brauchst ${f >= 1 ? fmtNum((f - 1) * 100, 0) + ' % mehr' : fmtNum((1 - f) * 100, 0) + ' % weniger'} als das Modell</div>` : '<div>— Noch keine Fahrten. Das Modell rechnet mit Faktor 1,00.</div>';
    $('#tripList').innerHTML = S.trips.slice().reverse().slice(0, 60).map((x, i) => `<div class="item"><span class="cdot" style="background:${x.auto ? '#5fc4b8' : '#8a9099'}"></span><div><b>${new Date(x.start).toLocaleDateString('de-DE')} ${x.auto ? fmtTime(x.start) + '–' + fmtTime(x.end) : ''}</b> · ${fmtNum(x.km)} km · ${fmtNum(x.kWh)} kWh · <b>${fmtNum(x.kWh / x.km * 100)} kWh/100</b><div class="small muted">Ø ${x.avgSpeed} km/h${x.temp != null ? ' · ' + Math.round(x.temp) + ' °C' : ''}${x.socFrom != null ? ` · ${Math.round(x.socFrom)} → ${Math.round(x.socTo)} %` : ''} · Modell ${fmtNum(x.modelKWh)} kWh${x.note ? ' · ' + esc(x.note) : ''}</div></div><button class="btn" data-del="${S.trips.length - 1 - i}">✕</button></div>`).join('') || '<div class="small muted">Noch keine Fahrten.</div>';
    $('#tripList').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { if (confirm('Fahrt löschen?')) { S.trips.splice(+b.dataset.del, 1); save(); this.render(); } });
    $('#chargeList').innerHTML = S.charges.slice().reverse().slice(0, 60).map(x => `<div class="item"><span class="cdot" style="background:${providerOf(x.name).color}"></span><div><b>${new Date(x.start).toLocaleDateString('de-DE')} ${fmtTime(x.start)}</b> · ${fmtNum(x.kWh)} kWh · ${money(x.cost, x.cur || 'EUR')}<div class="small muted">${esc(x.name || x.provider)} · ${x.socFrom != null ? Math.round(x.socFrom) + ' → ' + Math.round(x.socTo) + ' %' : ''} · max ${x.maxKW} kW · ${Math.round((x.end - x.start) / 60000)} min</div></div><span></span></div>`).join('') || '<div class="small muted">Noch keine Ladevorgänge erfasst. Sie werden automatisch erkannt, solange die App offen und der Adapter verbunden ist.</div>';
  }
}
