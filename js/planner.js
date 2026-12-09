// Ladestopp-Planer: wählt Ladestopps entlang einer Route nach Restakku, Verbrauch,
// Ladeleistung, Lieblingsanbietern, Umweg und Belegung.
import { S, providerOf, tariffOf, personalFactor, toDisplay, toEUR, priceFor, isAC } from './store.js';
import { officialAlong, attachOfficial } from './official.js';
import { ampAlong, attachAmp, hasLive, liveAvail, ampCovers } from './ampwhere.js';
import { hasOCM, searchBlocked, chargersAlong, chargersBySampling, chargersOCM, mergeSources, searchLog, searchStats, availability, route as calcRoute, dist, consumptionAt } from './tomtom.js';
// Texte in der App-Sprache (Hinweise erscheinen im Fahrplan)
const W = (de, en) => (S.uiLang === 'en' ? en : de);

export function curveKW(soc) {
  const c = S.vehicle.curve;
  if (soc <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (soc <= c[i][0]) {
    const [s0, p0] = c[i - 1], [s1, p1] = c[i];
    return p0 + (p1 - p0) * (soc - s0) / (s1 - s0);
  }
  return c[c.length - 1][1];
}
export function chargeMinutes(from, to, stationKW, tempC = 20, ac = false) {
  const cap = S.vehicle.capacity;
  if (ac) { const p = Math.max(1, Math.min(stationKW || 11, S.vehicle.acMaxKW || 11)) * 0.92; return to > from ? (to - from) / 100 * cap / p * 60 + 2 : 0; }
  const cold = tempC < 10 ? 0.75 : tempC < 20 ? 0.9 : 1;   // kalter Akku lädt langsamer (vorwärmen!)
  let h = 0;
  for (let s = Math.max(0, from); s < to; s += 1) {
    const p = Math.max(5, Math.min(curveKW(s) * cold, (stationKW || 50) * 0.95, S.vehicle.maxKW));
    h += Math.min(1, to - s) * cap / 100 / p;
  }
  return to > from ? h * 60 + 3 : 0;
}
// Kosten eines Stopps: nativ in der Währung des Anbieters und umgerechnet in die Anzeigewährung
export function stopCost(c, kWh, minutes, at = Date.now()) {
  const pr = priceFor(c, at), t = tariffOf(c?.prov?.id || 'other');
  const grid = kWh * (1 + (S.lossPct || 0) / 100);
  let cost = grid * (pr.price || 0);
  if (pr.perSession != null) cost += (pr.perSession || 0) + (pr.perHour || 0) * minutes / 60;   // offizielle Station: Grund- und Zeitpreis
  else if (t.block && minutes > (t.from || 0)) cost += (minutes - (t.from || 0)) * t.block;
  return { native: cost, cur: pr.cur, disp: toDisplay(cost, pr.cur), price: pr.price, src: pr.src };
}

export function cumulative(rt, tempC, factor) {
  const pts = rt.points, d = new Float64Array(pts.length), e = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) d[i] = d[i - 1] + dist(pts[i - 1], pts[i]);
  // Energie je Abschnitt (Leg) aus TomTom anteilig nach Strecke verteilen
  let i0 = 0;
  rt.legs.forEach((leg, li) => {
    const i1 = rt.legEnd[li];
    const legM = d[i1] - d[i0] || 1;
    const avgKmh = leg.sec ? leg.km / (leg.sec / 3600) : 90;
    const kWh = leg.kWh != null ? leg.kWh : consumptionAt(Math.max(40, Math.min(S.plan.maxSpeed, avgKmh)), tempC, factor) * leg.km / 100;
    for (let i = i0 + 1; i <= i1; i++) e[i] = e[i0] + kWh * (d[i] - d[i0]) / legM;
    i0 = i1;
  });
  return { d, e };
}
function nearestIndex(pts, p) {
  let best = 0, bd = Infinity;
  const cosL = Math.cos(p.lat * Math.PI / 180);
  for (let i = 0; i < pts.length; i += 1) {
    const dy = pts[i].lat - p.lat, dx = (pts[i].lon - p.lon) * cosL, q = dx * dx + dy * dy;
    if (q < bd) { bd = q; best = i; }
  }
  return best;
}

// Ladestationen entlang einer Route in Abschnitten holen (TomTom liefert max. 20 je Abfrage)
export async function loadChargers(rt, cum, minKW) {
  const segM = 120000, segs = [];
  let start = 0;
  for (let i = 1; i < rt.points.length; i++) {
    if (cum.d[i] - cum.d[start] >= segM || i === rt.points.length - 1) { segs.push([start, i]); start = i; }
  }
  const errs = [], opt = { minKW, highKW: S.plan.minKW, maxDetourKm: S.plan.maxDetourKm };
  const settle = rs => rs.flatMap(r => r.status === 'fulfilled' ? r.value : (errs.push(r.reason?.message || String(r.reason)), []));
  // 1) TomTom-Streckensuche und Open Charge Map parallel, je Abschnitt.
  //    Liegt die ganze Strecke in Ländern mit Ampwhere (RO, BG, GR, HU, MD, RS), reicht Ampwhere + Open Charge Map:
  //    das spart TomTom-Kontingent und mehrere Sekunden.
  const ampOnly = ampCovers(rt.points);
  // TomTom-Suche ist knapp (2.500 Abfragen im Monat frei): mit Open-Charge-Map-Schlüssel zuerst OCM,
  // TomTom nur noch für die Lücken (siehe 2).
  const ocmFirst = hasOCM();
  const [tt, ocm] = await Promise.all([
    ampOnly || ocmFirst ? [] : Promise.allSettled(segs.map(([a, b]) => chargersAlong(rt.points.slice(a, b + 1), opt))).then(settle),
    Promise.allSettled(segs.map(([a, b]) => chargersOCM(rt.points.slice(a, b + 1), opt))).then(settle),
  ]);
  let list = mergeSources(dedupe(tt), ocm);
  // Offizielle AFIR-Daten (z. B. Griechenland): Preise anhängen und fehlende Stationen ergänzen
  try {
    await attachOfficial(list);
    list = mergeSources(list, await officialAlong(rt.points, { minKW, maxKm: Math.max(S.plan.maxDetourKm, 2) }));
  } catch (e) { errs.push('Offizielle Daten: ' + e.message); }
  // Ampwhere (RO, BG, GR, HU, MD, RS): Live-Belegung und Preise je Station, fehlende Stationen ergänzen
  try {
    await attachAmp(list);
    list = mergeSources(list, await ampAlong(rt.points, { minKW, maxKm: Math.max(S.plan.maxDetourKm, 2) }));
  } catch (e) { errs.push('Ampwhere: ' + e.message); }
  // Ampwhere nicht erreichbar: doch TomTom fragen
  if (ampOnly && !list.some(c => c.ampUid)) {
    const more = await Promise.allSettled(segs.map(([a, b]) => chargersAlong(rt.points.slice(a, b + 1), opt))).then(settle);
    list = mergeSources(list, dedupe(more));
  }
  const place = c => {
    if (c.idx == null) { c.idx = nearestIndex(rt.points, c); c.offM = cum.d[c.idx]; }
    c.prov = providerOf(c.name, c.brands);
    if (c.detourM == null) c.detourM = dist(c, rt.points[c.idx]) * 2;
    if (c.detourSec == null) c.detourSec = c.detourM / 13;
  };
  list.forEach(place);
  // 2) Lücken schließen: wo zwischen zwei brauchbaren Ladern (≥ 50 kW) mehr als 40 km nichts ist,
  //    dort zusätzlich per Umkreissuche suchen (TomTom liefert je Abfrage nur 20 Treffer)
  if (rt.source === 'TomTom' && !ampOnly && !searchBlocked()) {
    const useAlong = ocmFirst;   // Lücke per Streckensuche: 1 Abfrage je Lücke statt vieler Umkreissuchen
    const endM = cum.d[cum.d.length - 1];
    const good = list.filter(c => c.maxKW >= 50 || c.maxKW === 0).map(c => c.offM).sort((x, y) => x - y);
    const marks = [0, ...good, endM], gaps = [];
    for (let k = 1; k < marks.length; k++) if (marks[k] - marks[k - 1] > 40000) gaps.push([marks[k - 1], marks[k]]);
    // alle Lücken gleichzeitig (der Takt der TomTom-Abfragen wird zentral geregelt)
    const extras = await Promise.all(gaps.slice(0, 8).map(async ([g0, g1]) => {
      const i0 = cum.d.findIndex(d => d >= g0), i1 = Math.max(i0 + 1, cum.d.findIndex(d => d >= g1));
      try {
        const seg = rt.points.slice(i0, (i1 < 0 ? rt.points.length : i1) + 1);
        const extra = useAlong ? await chargersAlong(seg, { minKW, highKW: minKW, maxDetourKm: Math.max(S.plan.maxDetourKm, 3) })
          : await chargersBySampling(seg, { minKW, maxDetourKm: Math.max(S.plan.maxDetourKm, 3) });
        extra.forEach(place);
        await attachOfficial(extra).catch(() => {}); await attachAmp(extra).catch(() => {});
        return extra;
      } catch (e) { errs.push(e.message); return []; }
    }));
    extras.forEach(extra => { list = mergeSources(list, extra); });
  }
  loadChargers.errors = [...new Set([...errs, ...searchLog.splice(0)])];
  const maxOff = Math.max(S.plan.maxDetourKm, 3) * 1000 * 1.2;
  return list.filter(c => !c.sampled || dist(c, rt.points[c.idx]) <= maxOff).sort((a, b) => a.offM - b.offM);
}
function dedupe(arr) { const m = new Map(); arr.forEach(c => m.set(c.id, c)); return [...m.values()]; }

function score(c, ctx, reachM, posM) {
  const P = S.plan, prov = S.providers[c.prov.id] || {};
  const span = Math.max(1, reachM - posM);
  let s = 55 * (c.offM - posM) / span;                     // weit kommen = weniger Stopps
  s += 30 * Math.min(c.maxKW, P.prefKW) / P.prefKW;          // Ladeleistung
  if (prov.fav) s += 20;                                     // Lieblingsanbieter
  if (prov.credit > 0) s += 15;                              // Guthaben beim Anbieter → bevorzugt nutzen
  s -= (c.detourSec || 0) / 60 * 1.2;                        // Umweg
  const a = c.avail;
  if (a?.known) {
    if (a.avail >= P.minFree) s += 10;
    else if (a.avail === 0) s -= 35;
    if (a.oos >= a.total) s -= 100;
  }
  const t = tariffOf(c.prov.id);
  const pr = priceFor(c, ctx.etaAt ? ctx.etaAt(c) : Date.now());
  if (pr.price) s -= Math.max(0, toEUR(pr.price, pr.cur) - 0.35) * 30; // teure Lader etwas abwerten
  return s;
}

/**
 * Plant Ladestopps auf einer Route.
 * ctx: { startSoc, tempC, fixed: [{id, target}], avoid: Set, chargers }
 */
export function planStops(rt, cum, chargers, ctx) {
  const P = S.plan, cap = S.vehicle.capacity;
  const reserveKWh = P.reserve / 100 * cap, destKWh = P.destSoc / 100 * cap;
  const endM = cum.d[cum.d.length - 1], endE = cum.e[cum.e.length - 1];
  const eAt = m => { // Energie bei Streckenmeter m (lineare Suche reicht)
    let lo = 0, hi = cum.d.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum.d[mid] < m) lo = mid; else hi = mid; }
    const f = (m - cum.d[lo]) / ((cum.d[hi] - cum.d[lo]) || 1);
    return cum.e[lo] + f * (cum.e[hi] - cum.e[lo]);
  };
  const avgKWhPerM = endE / Math.max(1, endM);
  const usable = chargers.filter(c => {
    const pr = S.providers[c.prov.id];
    if (ctx.avoid?.has(c.id)) return false;
    if (pr && pr.on === false) return false;
    if (P.onlyFavs && !pr?.fav) return false;
    return true;
  });

  const stops = [], warnings = [];
  let posM = 0, posE = 0, kWh = ctx.startSoc / 100 * cap, n = 0;
  const fixed = ctx.fixed || [];
  while (n < 12) {
    const needToEnd = endE - posE;
    if (kWh - needToEnd >= destKWh - 0.01) break;               // Ziel erreichbar
    // weitester erreichbarer Punkt mit Reserve
    let lo = posM, hi = endM;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (kWh - (eAt(mid) - posE) >= reserveKWh) lo = mid; else hi = mid; }
    const reachM = lo;
    // Weiche Reserve: Lader bis zu 4 Prozentpunkte unter der Reserve (mind. 5 %) dürfen mitspielen,
    // bekommen aber Abzug je fehlendem Prozent. So gewinnt ein deutlich besserer Lader knapp dahinter
    // (z. B. Supernova Pitești statt Petrom 6 km davor).
    const softRes = Math.max(0.05, (P.reserve - 4) / 100) * cap;
    let lo3 = posM, hi3 = endM;
    for (let k = 0; k < 40; k++) { const mid = (lo3 + hi3) / 2; if (kWh - (eAt(mid) - posE) >= softRes) lo3 = mid; else hi3 = mid; }
    const softReachM = Math.max(reachM, lo3);
    const arrPct = c => (kWh - (eAt(c.offM) - posE) - (c.detourM || 0) * avgKWhPerM / 2) / cap * 100;
    let pick = null, alts = [];
    const fx = fixed[stops.length];
    if (fx) {
      pick = chargers.find(c => c.id === fx.id) || fx.c;
      if (pick && pick.offM == null) pick = null;
      if (pick && pick.offM > reachM) warnings.push(W(`${pick.name}: mit Reserve knapp – Ankunft unter ${P.reserve} %.`, `${pick.name}: tight on reserve – arrival below ${P.reserve} %.`));
    }
    let window = usable.filter(c => c.offM > posM + 15000 && c.offM <= softReachM);
    const ranked = (minKW, win = window) => win.filter(c => c.maxKW >= minKW || c.maxKW === 0)
      .map(c => { const a = arrPct(c); return { c, s: score(c, ctx, softReachM, posM) - Math.max(0, P.reserve - a) * 6 }; })
      .filter(x => arrPct(x.c) >= 4).sort((a, b) => b.s - a.s);
    let r = ranked(P.minKW);
    if (r.length && arrPct(r[0].c) < P.reserve) warnings.push(W(`${r[0].c.name}: Ankunft mit ca. ${Math.round(arrPct(r[0].c))} % – knapp unter deiner Reserve von ${P.reserve} %, dafür der bessere Lader.`, `${r[0].c.name}: arrival with approx. ${Math.round(arrPct(r[0].c))} % – just below your ${P.reserve} % reserve, but the better charger.`));
    // Kein starker Lader im üblichen Fenster: erst starke Lader auch in den ersten 15 km nehmen (z. B. in der eigenen Stadt
    // beim Losfahren mit wenig Akku) – 300 kW gleich am Anfang ist schneller als 50 kW später.
    if (!r.length) {
      const early = usable.filter(c => c.offM > posM + (stops.length ? 5000 : 0) && c.offM <= softReachM);
      r = ranked(P.minKW, early);
      if (r.length && r[0].c.offM <= posM + 15000) warnings.push(W(`${r[0].c.name}: gleich zu Beginn laden – weiter hinten ist in Reichweite kein Lader ab ${P.minKW} kW.`, `${r[0].c.name}: charge right at the start – further on there is no charger from ${P.minKW} kW in range.`));
    }
    if (!r.length) { r = ranked(50); if (r.length) warnings.push(W(`Abschnitt ab km ${Math.round(posM / 1000)}: kein Lader ab ${P.minKW} kW in Reichweite – nehme schwächeren.`, `Section from km ${Math.round(posM / 1000)}: no charger from ${P.minKW} kW in range – using a weaker one.`)); }
    if (!r.length && posM === 0) {
      // ganz am Anfang: auch Lader in den ersten 15 km (z. B. noch in der Stadt laden)
      window = usable.filter(c => c.offM <= reachM);
      r = ranked(P.minKW); if (!r.length) r = ranked(50);
      if (r.length) warnings.push(W('Akku reicht nicht bis zum nächsten Schnelllader an der Strecke – Ladestopp gleich am Anfang.', 'Battery does not reach the next fast charger on the route – charging stop right at the start.'));
    }
    if (!r.length) { r = ranked(0); }
    const dupe = (list, c) => list.some(a => a.id === c.id || (Math.abs(a.lat - c.lat) < 0.0015 && Math.abs(a.lon - c.lon) < 0.0015));
    alts = [];
    for (const x of r.slice(0, 10)) if (alts.length < 8 && !dupe(alts, x.c)) alts.push(x.c);
    // Mehr Auswahl zum Tauschen: auch schwächere Lader (ab 50 kW) im Umkreis von 20 km um den besten, je Standort einmal
    const best = pick || alts[0];
    if (best) {
      const near = ranked(Math.min(P.minKW, 50)).map(x => x.c).filter(c => Math.abs(c.offM - best.offM) <= 20000);
      for (const c of [...near, ...r.slice(8).map(x => x.c)]) {
        if (alts.length >= 14) break;
        if (!dupe(alts, c)) alts.push(c);
      }
    }
    if (!pick) pick = alts[0];
    if (!pick && kWh - needToEnd >= reserveKWh) {
      // Kein Lader mehr, aber das Ziel ist mit Reserve erreichbar – nur der Wunsch-Akku am Ziel wird knapp verfehlt
      const a = (kWh - needToEnd) / cap * 100;
      warnings.push(W(`Ankunft mit ca. ${Math.round(a)} % statt ${P.destSoc} % – auf den letzten km gibt es keinen Lader mehr. Beim letzten Stopp etwas länger laden oder „Akku am Ziel“ senken.`, `Arrival with approx. ${Math.round(a)} % instead of ${P.destSoc} % – no charger on the last km. Charge a little longer at the last stop or lower “Battery at destination”.`));
      return { stops, warnings, feasible: true, arriveSoc: a };
    }
    if (!pick) {
      warnings.push(W(`Ab km ${Math.round(posM / 1000)} kein Lader in Reichweite (bis km ${Math.round(reachM / 1000)}). Mehr Akku beim Start, größeren Umweg oder weitere Anbieter zulassen.`, `From km ${Math.round(posM / 1000)} no charger in range (up to km ${Math.round(reachM / 1000)}). More battery at start, a larger detour or more providers needed.`));
      return { stops, warnings, feasible: false, arriveSoc: (kWh - needToEnd) / cap * 100 };
    }
    // Ankunft am Lader
    const detourKWh = (pick.detourM || 0) * avgKWhPerM;
    const arrE = kWh - (eAt(pick.offM) - posE) - detourKWh / 2;
    const arriveSoc = arrE / cap * 100;
    // Ladeziel: genug bis zum Ziel bzw. bis zum nächsten sinnvollen Stopp
    const remain = endE - eAt(pick.offM) + destKWh + detourKWh / 2 + 0.04 * cap;
    let target = Math.min(P.chargeTo, Math.ceil(remain / cap * 100));
    // Reicht auch volles Laden nicht bis zum Ziel, kommt ohnehin noch ein Stopp: dann nur im schnellen Bereich laden (bis 80 %)
    if (remain / cap * 100 > P.chargeTo) target = Math.min(P.chargeTo, 80);
    // Hoher Wunsch-Akku am Ziel (nahe/über „laden bis“): der letzte Stopp darf dafür über das Ladelimit laden,
    // sonst ist das Ziel nie erreichbar oder es braucht unnötige Zusatzstopps
    const remainPct = Math.ceil(remain / cap * 100);
    if (remainPct > P.chargeTo && remainPct <= 100 && P.destSoc >= P.chargeTo - 15) target = remainPct;
    target = Math.max(target, Math.ceil(arriveSoc + 10));
    if (fx?.target) target = fx.target;
    target = Math.min(100, target);
    // Mit Vorwärmen (XPENG-Navigation) kommt der Akku warm an, sonst zählt die Außentemperatur
    const tempC = S.warn?.preheat !== false ? 25 : (ctx.tempC ?? 15);
    const min = chargeMinutes(arriveSoc, target, pick.maxKW, tempC, isAC(pick));
    const addKWh = (target - arriveSoc) / 100 * cap;
    const sc = stopCost(pick, addKWh, min, ctx.etaAt ? ctx.etaAt(pick) + stops.reduce((a, x) => a + x.min * 60000, 0) : Date.now());
    stops.push({ c: pick, offKm: pick.offM / 1000, arriveSoc, target, min, kWh: addKWh, cost: sc.disp, costNative: sc.native, cur: sc.cur, price: sc.price, priceSrc: sc.src, detourMin: (pick.detourSec || 0) / 60, alts: alts.filter(a => a.id !== pick.id) });
    posM = pick.offM; posE = eAt(pick.offM); kWh = target / 100 * cap - detourKWh / 2; n++;
  }
  const arriveSoc = (kWh - (endE - posE)) / cap * 100;
  return { stops, warnings, feasible: true, arriveSoc };
}

/** Komplettplanung für eine Route inkl. genauer Zeiten mit Ladestopps */
export async function planFull(rt, waypoints, opt) {
  const factor = S.useFactor ? personalFactor() : 1;
  const cum = cumulative(rt, opt.tempC, factor);
  // Reicht der Akku sicher bis ans Ziel (Stadt, kurze Strecken), entfällt die Ladersuche – das spart die meiste Zeit
  const needKWh = cum.e[cum.e.length - 1] || 0, cap = S.vehicle.capacity;
  const arrSocEst = opt.startSoc - needKWh / cap * 100;
  const noCharge = !opt.chargers && !(opt.fixed?.length) && arrSocEst >= Math.max(S.plan.destSoc || 0, S.plan.reserve || 0) + 8;
  const chargers = opt.chargers || (noCharge ? [] : await loadChargers(rt, cum, Math.min(S.plan.minKW, 50)));
  // Belegung der besten Kandidaten vorab laden (begrenzt)
  const tStart = opt.departTime || Date.now(), totM = cum.d[cum.d.length - 1] || 1;
  opt = { ...opt, etaAt: c => tStart + (c.offM / totM) * rt.sec * 1000 };
  const prelim = planStops(rt, cum, chargers, opt);
  const toCheck = new Set();
  prelim.stops.forEach(s => { toCheck.add(s.c); s.alts.slice(0, 3).forEach(a => toCheck.add(a)); });
  await Promise.allSettled([...toCheck].filter(c => hasLive(c) && !(c.ampUid && c.avail?.known)).map(async c => { c.avail = await liveAvail(c); }));
  const plan = planStops(rt, cum, chargers, opt);
  plan.searchErrors = opt.chargers || noCharge ? [] : (loadChargers.errors || []);
  plan.noCharge = noCharge;
  if (!chargers.length && !noCharge) plan.warnings.unshift('Keine Ladestationen entlang der Strecke gefunden' + (plan.searchErrors.length ? ' – TomTom meldet: ' + plan.searchErrors.slice(0, 2).join(' / ') : '.'));
  plan.chargers = chargers; plan.cum = cum; plan.factor = factor; plan.rt = rt;
  plan.chargeMin = plan.stops.reduce((a, s) => a + s.min, 0);
  plan.cost = plan.stops.reduce((a, s) => a + s.cost, 0);
  plan.kWh = cum.e[cum.e.length - 1];
  // Zeiten: Route mit Ladestopps als Zwischenzielen neu berechnen
  plan.legTimes = null;
  if (plan.stops.length && rt.source === 'TomTom') {
    try {
      const wpOff = waypoints.map((w, i) => ({ p: w, off: i === 0 ? 0 : cum.d[rt.legEnd[i - 1]] }));
      const all = [...wpOff.map(x => ({ ...x, stop: null })), ...plan.stops.map(s => ({ p: s.c, off: s.c.offM, stop: s }))].sort((a, b) => a.off - b.off);
      const [r2] = await calcRoute(all.map(x => x.p), { ...opt, alternatives: 0 });
      plan.rt2 = r2; plan.order = all;
      plan.driveSec = r2.sec; plan.delaySec = r2.delaySec; plan.km = r2.km;
    } catch (e) { plan.warnings.push(W('Zeiten mit Ladestopps nicht genau: ', 'Times with charging stops not exact: ') + e.message); }
  }
  if (!plan.driveSec) {
    plan.driveSec = rt.sec + plan.stops.reduce((a, s) => a + (s.c.detourSec || 0), 0);
    plan.delaySec = rt.delaySec; plan.km = rt.km;
  }
  // Ankunftszeiten
  const t0 = opt.departTime || Date.now();
  let t = t0;
  plan.timeline = [];
  if (plan.rt2 && plan.order) {
    plan.order.forEach((x, i) => {
      if (i > 0) t += plan.rt2.legs[i - 1].sec * 1000;
      plan.timeline.push({ t, x });
      if (x.stop) { x.stop.eta = t; t += x.stop.min * 60000; x.stop.etd = t; }
    });
  } else {
    const speed = rt.km / (rt.sec || 1); // km/s
    plan.stops.forEach(s => { s.eta = t0 + s.offKm / speed * 1000 + plan.stops.filter(o => o.offKm < s.offKm).reduce((a, o) => a + o.min * 60000, 0); s.etd = s.eta + s.min * 60000; });
    t = t0 + (plan.driveSec + plan.chargeMin * 60) * 1000;
  }
  plan.arrival = t;
  plan.totalSec = (t - t0) / 1000;
  return plan;
}

// Energiebedarf/Ladestand-Verlauf für das Diagramm
export function socProfile(plan, startSoc) {
  const cap = S.vehicle.capacity, { d, e } = plan.cum, out = [];
  let soc = startSoc, lastE = 0, si = 0;
  const step = Math.max(1, Math.floor(d.length / 300));
  for (let i = 0; i < d.length; i += step) {
    while (si < plan.stops.length && d[i] >= plan.stops[si].c.offM) {
      const s = plan.stops[si];
      out.push({ km: s.offKm, soc: s.arriveSoc }, { km: s.offKm, soc: s.target, stop: si + 1 });
      soc = s.target; lastE = s.c.offM ? interpE(plan, s.c.offM) : lastE; si++;
    }
    out.push({ km: d[i] / 1000, soc: soc - (e[i] - lastE) / cap * 100 });
  }
  return out;
}
function interpE(plan, m) {
  const { d, e } = plan.cum;
  let i = 0; while (i < d.length - 1 && d[i + 1] < m) i++;
  return e[i];
}
