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
  catch (e) { return 'nicht erreichbar (' + e.message + ')'; }
}
