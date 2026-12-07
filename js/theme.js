// Tag-/Nachtansicht für die ganze App (und die Navi-Karte): automatisch nach Sonnenstand oder fest
import { S } from './store.js';

// Sonne über dem Horizont? (grobe Formel, genügt für Tag-/Nachtfarben; Dämmerung bis −3° zählt noch als Tag)
export function sunUp(lat, lon, d = new Date()) {
  const rad = Math.PI / 180, day = (d - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const decl = -23.44 * Math.cos(rad * 360 / 365 * (day + 10));
  const ha = ((d.getUTCHours() + d.getUTCMinutes() / 60 + lon / 15) - 12) * 15;
  const alt = Math.asin(Math.sin(lat * rad) * Math.sin(decl * rad) + Math.cos(lat * rad) * Math.cos(decl * rad) * Math.cos(ha * rad)) / rad;
  return alt > -3;
}
let lastPos = null;
export function setThemePos(p) { if (p && Number.isFinite(p.lat)) lastPos = p; }
export function isDay() {
  if (S.theme === 'day') return true;
  if (S.theme === 'night') return false;
  const p = lastPos || { lat: 44.3, lon: 23.8 };
  return sunUp(p.lat, p.lon);
}
const hooks = [];
export function onTheme(f) { hooks.push(f); }
export function applyUiTheme() {
  const day = isDay(), want = day ? 'light' : 'dark';
  const el = document.documentElement;
  if (el.dataset.theme !== want) {
    el.dataset.theme = want;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', day ? '#ffffff' : '#141518');
  }
  hooks.forEach(f => { try { f(day); } catch {} });
  return day;
}
