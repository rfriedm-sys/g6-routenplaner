// Vignetten und Maut je Land (Pkw bis 3,5 t, Elektroauto) – Stand Dezember 2026, recherchiert.
// Länder kommen aus den TomTom-Routenabschnitten (ISO-3-Codes). Kauf-Links sind die offiziellen Portale.
import { S, save } from './store.js';

// Eingebauter Stand (Ersatz, falls data/tolls.json nicht lädt). Aktuelle Regeln kommen aus data/tolls.json,
// die monatlich geprüft und aktualisiert wird – so muss für neue Regeln keine neue App-Version erscheinen.
export let TOLLS = {
  ROU: { cc: 'RO', name: ['Rumänien', 'Romania'], kind: 'vignette', what: ['Rovinietă – Pflicht auf allen Straßen außerhalb von Orten (Autobahn und DN). Elektroautos zahlen den günstigsten Tarif (wie Euro 6).', 'Rovinietă – required on all roads outside towns (motorways and national roads). EVs pay the lowest rate (like Euro 6).'], url: 'https://www.erovinieta.ro' },
  HUN: { cc: 'HU', name: ['Ungarn', 'Hungary'], kind: 'vignette', what: ['e-matrica für Autobahnen und Schnellstraßen. Keine Befreiung für Elektroautos.', 'e-matrica for motorways and expressways. No exemption for EVs.'], url: 'https://ematrica.nemzetiutdij.hu' },
  BGR: { cc: 'BG', name: ['Bulgarien', 'Bulgaria'], kind: 'vignette', what: ['e-Vignette (BGTOLL) – Pflicht auf allen Straßen außerhalb von Orten. Keine Befreiung für Elektroautos.', 'e-vignette (BGTOLL) – required on all roads outside towns. No exemption for EVs.'], url: 'https://web.bgtoll.bg' },
  CZE: { cc: 'CZ', name: ['Tschechien', 'Czechia'], kind: 'exempt', what: ['Elektroautos sind von der Vignette befreit – aber nur, wenn das Fahrzeug vorher bei eDálnice als befreit angemeldet wurde, sonst Strafe.', 'EVs are exempt from the vignette – but only if the vehicle has been registered as exempt with eDálnice beforehand, otherwise a fine.'], url: 'https://edalnice.gov.cz' },
  SVK: { cc: 'SK', name: ['Slowakei', 'Slovakia'], kind: 'vignette', what: ['eznámka für Autobahnen und Schnellstraßen. Keine Befreiung für Elektroautos.', 'eznámka for motorways and expressways. No exemption for EVs.'], url: 'https://eznamka.sk' },
  AUT: { cc: 'AT', name: ['Österreich', 'Austria'], kind: 'vignette', what: ['Digitale Vignette (ASFINAG); einige Tunnel/Pässe kosten extra (Streckenmaut). Online gekaufte Vignette gilt erst nach 18 Tagen – vorher in der Unterwegs-Verkaufsstelle oder App kaufen.', 'Digital vignette (ASFINAG); some tunnels/passes cost extra. A vignette bought online is valid only after 18 days unless bought on the road or in the app.'], url: 'https://shop.asfinag.at' },
  SVN: { cc: 'SI', name: ['Slowenien', 'Slovenia'], kind: 'vignette', what: ['e-Vinjeta für Autobahnen. Keine Befreiung für Elektroautos.', 'e-vinjeta for motorways. No exemption for EVs.'], url: 'https://evinjeta.dars.si' },
  CHE: { cc: 'CH', name: ['Schweiz', 'Switzerland'], kind: 'vignette', what: ['E-Vignette für Autobahnen (Jahresvignette).', 'E-vignette for motorways (annual).'], url: 'https://www.e-vignette.ch' },
  MDA: { cc: 'MD', name: ['Moldau', 'Moldova'], kind: 'vignette', what: ['Vinietă für alle Straßen – für ausländische Fahrzeuge Pflicht.', 'Vinietă for all roads – required for foreign vehicles.'], url: 'https://evinieta.gov.md' },
  SRB: { cc: 'RS', name: ['Serbien', 'Serbia'], kind: 'booth', what: ['Maut an Mautstellen auf Autobahnen (bar in Dinar/Euro oder Karte). Außerhalb der EU: Grenzkontrolle, Grüne Karte mitführen, Roaming teuer.', 'Tolls at booths on motorways (cash or card). Outside the EU: border control, carry the green card, roaming is expensive.'], url: null },
  GRC: { cc: 'GR', name: ['Griechenland', 'Greece'], kind: 'booth', what: ['Maut an Mautstellen auf Autobahnen (Karte oder bar).', 'Tolls at booths on motorways (card or cash).'], url: null },
  HRV: { cc: 'HR', name: ['Kroatien', 'Croatia'], kind: 'booth', what: ['Streckenmaut auf Autobahnen (Karte oder bar).', 'Distance-based motorway toll (card or cash).'], url: null },
  ITA: { cc: 'IT', name: ['Italien', 'Italy'], kind: 'booth', what: ['Streckenmaut auf Autobahnen.', 'Distance-based motorway toll.'], url: null },
  FRA: { cc: 'FR', name: ['Frankreich', 'France'], kind: 'booth', what: ['Streckenmaut auf den meisten Autobahnen.', 'Distance-based toll on most motorways.'], url: null },
  POL: { cc: 'PL', name: ['Polen', 'Poland'], kind: 'booth', what: ['Maut auf einzelnen Autobahnabschnitten (A1, A2, A4) – teils elektronisch (e-TOLL).', 'Tolls on some motorway sections (A1, A2, A4) – partly electronic (e-TOLL).'], url: 'https://etoll.gov.pl' },
  MKD: { cc: 'MK', name: ['Nordmazedonien', 'North Macedonia'], kind: 'booth', what: ['Maut an Mautstellen. Außerhalb der EU: Grenzkontrolle.', 'Tolls at booths. Outside the EU: border control.'], url: null },
  TUR: { cc: 'TR', name: ['Türkei', 'Turkey'], kind: 'booth', what: ['Elektronische Maut (HGS) – Aufkleber nötig.', 'Electronic toll (HGS) – sticker needed.'], url: null },
};
const tx = a => a[S.uiLang === 'en' ? 1 : 0];
export let tollsUpdated = '2026-12-08';
// Aktuelle Regeln laden (einmal je Sitzung; der Service Worker liefert offline die letzte Fassung)
export const tollsReady = fetch('data/tolls.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(j => {
  if (j?.countries && Object.keys(j.countries).length > 5) { TOLLS = j.countries; tollsUpdated = j.updated || tollsUpdated; }
}).catch(() => {});
export const tollsStale = () => Date.now() - new Date(tollsUpdated).getTime() > 180 * 86400000;

/** Hinweise für eine Route: Länder in Reihenfolge → was nötig ist, ob schon eingetragen gültig */
export function tollNotes(countries, when = Date.now()) {
  return [...new Set(countries)].map(iso => { if (!TOLLS[iso]) return null; const v = vignette(iso);
    return { iso, ...TOLLS[iso], nameT: tx(TOLLS[iso].name), whatT: tx(TOLLS[iso].what), checked: TOLLS[iso].checked || tollsUpdated, until: v?.until || null, from: v?.from || null,
      ok: !!v && (!v.from || new Date(v.from + 'T00:00') <= new Date(when)) && new Date(v.until + 'T23:59') >= new Date(when) }; }).filter(Boolean);
}
// Gespeichert je Land: { from: 'JJJJ-MM-TT' (gekauft/gültig ab), until: 'JJJJ-MM-TT', perm: true bei Anmeldung (CZ) }
// (ältere Fassung: nur das Ablaufdatum als Text – wird hier mit gelesen)
export function vignette(iso) { const v = (S.vignettes || {})[iso]; return !v ? null : typeof v === 'string' ? { until: v } : v; }
// dur: gewählte Laufzeit (z. B. '10d', '12m') – undefined = unverändert lassen, null = löschen (von Hand gesetztes Ablaufdatum)
export function setVignette(iso, until, from, dur) {
  S.vignettes = { ...(S.vignettes || {}) };
  if (until) {
    const o = { ...(vignette(iso) || {}), until, ...(from !== undefined ? { from } : {}), ...(until === '2099-12-31' ? { perm: true } : {}) };
    if (dur) o.dur = dur; else if (dur === null) delete o.dur;
    if (!o.from) delete o.from;
    S.vignettes[iso] = o;
  } else delete S.vignettes[iso];
  save();
}
// Plausibles Datum? Beim Tippen meldet der Browser schon nach der ersten Jahresziffer „0002-…“ – das nie speichern
export const isDate = v => /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v || '') && !isNaN(new Date(v + 'T12:00'));
export const nameOf = iso => TOLLS[iso] ? tx(TOLLS[iso].name) : iso;
// Laufzeiten, die es in den Ländern gibt – zum schnellen Ausrechnen des Ablaufdatums aus dem Kaufdatum
export const DURATIONS = [['1d', ['1 Tag', '1 day']], ['7d', ['7 Tage', '7 days']], ['10d', ['10 Tage', '10 days']], ['30d', ['30 Tage', '30 days']], ['1m', ['1 Monat', '1 month']], ['2m', ['2 Monate', '2 months']], ['3m', ['3 Monate', '3 months']], ['12m', ['12 Monate', '12 months']], ['year', ['Kalenderjahr', 'Calendar year']]];
export const durName = k => tx((DURATIONS.find(d => d[0] === k) || [0, ['', '']])[1]);
export function untilFrom(from, dur) {
  if (!isDate(from)) return null;
  const d = new Date(from + 'T12:00'), n = parseInt(dur, 10);
  if (dur === 'year') return `${d.getFullYear()}-12-31`;
  if (/d$/.test(dur)) d.setDate(d.getDate() + n - 1);
  else { d.setMonth(d.getMonth() + n); d.setDate(d.getDate() - 1); }
  return d.toISOString().slice(0, 10);
}
// Kalendertage bis zum Ablauf (0 = läuft heute ab)
export const daysLeft = (until, now = Date.now()) => { const d = new Date(now); d.setHours(12, 0, 0, 0); return Math.round((new Date(until + 'T12:00') - d) / 86400000); };
/** Vignetten, die bald (≤ 14 Tage) ablaufen oder gerade abgelaufen sind (≤ 7 Tage) */
export function expiring(now = Date.now()) {
  return Object.keys(S.vignettes || {}).map(iso => ({ iso, ...vignette(iso) })).filter(v => v.until && !v.perm)
    .map(v => ({ ...v, days: daysLeft(v.until, now) })).filter(v => v.days <= 14 && v.days >= -7);
}
