// Adresse des eigenen Servers (Cloudflare Worker). Wird beim Einrichten automatisch nach data/worker.json geschrieben.
import { S } from './store.js';
let p;
export function serverUrl() {
  if (S.serverUrl) return Promise.resolve(S.serverUrl.replace(/\/$/, ''));
  if (!p) p = fetch('data/worker.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : {}).then(j => (j.url || '').replace(/\/$/, '')).catch(() => '');
  return p;
}
export async function serverHealth() {
  const u = await serverUrl(); if (!u) return 'noch nicht eingerichtet';
  try { const j = await (await fetch(u + '/health', { cache: 'no-store' })).json(); return j.ok ? 'ok · ' + u.replace('https://', '') : 'Fehler'; }
  catch (e) { return (S.uiLang === 'en' ? 'not reachable (' : 'nicht erreichbar (') + e.message + ')'; }
}

// ---- Zugangscode: jede Anfrage an den eigenen Server trägt ihn im Header X-Access ----
export const hasAccess = () => !!S.access?.code;
export function accessHeaders(h = {}) { return S.access?.code ? { ...h, 'X-Access': S.access.code } : h; }
/** Anfrage an den eigenen Server; 401/403 merkt sich den Zustand für die Anzeige in den Einstellungen */
export async function serverFetch(path, opts = {}) {
  const base = await serverUrl(); if (!base) throw new Error('Server noch nicht eingerichtet');
  if (!S.access?.code) { const e = new Error('Kein Zugangscode'); e.code = 'no_access'; throw e; }
  const r = await fetch(base + path, { ...opts, headers: accessHeaders(opts.headers || {}) });
  if (r.status === 401 || r.status === 403) {
    const j = await r.clone().json().catch(() => ({}));
    S.access.state = j.code || (r.status === 403 ? 'blocked' : 'no_access');
    const e = new Error(j.error || 'Kein Zugang'); e.code = S.access.state; throw e;
  }
  if (S.access.state) S.access.state = '';
  return r;
}
/** Zugangscode prüfen (Name, Admin) */
export async function whoAmI(code) {
  const base = await serverUrl(); if (!base) throw new Error('Server noch nicht eingerichtet');
  const r = await fetch(base + '/me', { headers: { 'X-Access': code }, cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'HTTP ' + r.status); e.code = j.code; throw e; }
  return j;
}
