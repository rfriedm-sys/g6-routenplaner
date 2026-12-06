// Einstellungen per Link auf ein anderes Gerät übertragen (z. B. iPhone → Browser im XPENG).
// Die Daten stehen im Teil nach „#“: der wird vom Browser nie an einen Server geschickt.
import { S, save } from './store.js';

const KEYS = ['tomtomKey', 'ocmKey', 'providers', 'customProviders', 'stationPrices', 'favorites', 'recent', 'plan', 'vehicle', 'warn',
  'currency', 'homePrice', 'homeCur', 'fx', 'navMap', 'navView', 'useFactor', 'lossPct'];

const b64u = bytes => { let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

export async function makeLink(withKeys = true) {
  const data = {};
  for (const k of KEYS) if (S[k] !== undefined && (withKeys || !/Key$/.test(k))) data[k] = S[k];
  const raw = new TextEncoder().encode(JSON.stringify(data));
  let payload;
  if (typeof CompressionStream !== 'undefined') payload = 'z' + b64u(await pipe(raw, new CompressionStream('deflate-raw')));
  else payload = 'j' + b64u(raw);
  return location.origin + location.pathname + '#import=' + payload;
}

async function decode(payload) {
  const bytes = unb64u(payload.slice(1));
  const raw = payload[0] === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}

/** Beim Start: Link mit #import=… erkennen, nachfragen, übernehmen */
export async function checkImport(onDone) {
  const m = location.hash.match(/^#import=(.+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);   // Daten nicht im Verlauf lassen
  let d;
  try { d = await decode(m[1]); } catch { onDone?.('Übertragungs-Link ist unvollständig oder beschädigt.'); return; }
  const parts = [d.tomtomKey && 'TomTom-Schlüssel', d.ocmKey && 'Open-Charge-Map-Schlüssel', d.providers && 'Anbieter und Tarife',
    d.favorites?.length && `${d.favorites.length} Adressbuch-Einträge`, d.stationPrices && Object.keys(d.stationPrices).length && 'Stationspreise', d.vehicle && 'Fahrzeug'].filter(Boolean);
  if (!confirm('Einstellungen von deinem anderen Gerät übernehmen?\n\n' + parts.join(', ') + '\n\nDie bisherigen Einstellungen in diesem Browser werden ersetzt (Fahrten und Ladevorgänge bleiben).')) { onDone?.('Übertragung abgebrochen.'); return; }
  for (const k of KEYS) if (d[k] !== undefined) S[k] = d[k];
  save();
  onDone?.('Übernommen: ' + parts.join(', '), true);
}
