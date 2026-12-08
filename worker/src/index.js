// EV Routeplaner – kleiner privater Server (Cloudflare Worker, kostenloser Tarif)
//  GET  /amp/:cc        Ampwhere-Ladedaten eines Landes (mit Erlaubnis von Ampwhere, nicht kommerziell), durchgereicht
//  GET  /sync/:hash     verschlüsselte Einstellungen lesen
//  PUT  /sync/:hash     verschlüsselte Einstellungen speichern (der Server kann sie nicht lesen)
//  POST /tts           natürliche Sprachausgabe (Deepgram Aura 2 über Cloudflare Workers AI, Englisch)
//  GET  /me            wer bin ich (Name, Admin?) – mit Zugangscode
//  GET/POST /admin/codes, POST /admin/codes/:code   Zugangscodes verwalten (nur Admin)
//  POST /admin/bootstrap  ersten Admin-Code anlegen (nur solange es noch keinen gibt)
//  GET  /health
// Alles außer /health braucht einen gültigen Zugangscode im Header X-Access.
const ALLOWED = ['https://rfriedm-sys.github.io', 'http://localhost:8765'];
const COUNTRIES = new Set(['ro', 'bg', 'gr', 'hu', 'md', 'rs']);
let FX = null;
const OSM = new Map();   // OpenStreetMap-Antworten, 30 min je Server-Instanz   // BNR-Kurs, je Server-Instanz 1 h zwischengespeichert
const CODE_CACHE = new Map(), TTS_COUNT = new Map(), FAILS = new Map(), WRITES = new Map(), AMP = new Map();
let HAS_ADMIN = false;
const CODE_RE = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
// einfacher Zähler je Server-Instanz und Zeitfenster
const bump = (map, key, windowMs) => { const k = key + '|' + Math.floor(Date.now() / windowMs), n = (map.get(k) || 0) + 1; map.set(k, n); if (map.size > 5000) map.clear(); return n; };   // kurzer Zwischenspeicher je Server-Instanz, spart KV-Lesezugriffe
// Lesbare Codes ohne verwechselbare Zeichen (kein 0/O, 1/I/L), z. B. 7KQF-M3XT-9PRA
function newCode() {
  const A = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', b = crypto.getRandomValues(new Uint8Array(12));
  const s = [...b].map(x => A[x % A.length]).join('');
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
}
const VOICES = new Set(['thalia', 'luna', 'helena', 'athena', 'asteria', 'orion', 'arcas', 'apollo', 'zeus', 'hermes', 'aurora', 'iris', 'delia', 'cora', 'draco', 'jupiter']);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Access', 'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    };
    const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (url.pathname === '/health') return json({ ok: true, sync: !!env.SYNC, tts: !!env.AI });
    // Nur die eigene App darf den Server nutzen (kein offener Proxy)
    if (!ALLOWED.includes(origin)) return json({ error: 'forbidden' }, 403);

    let m;
    const ip = req.headers.get('CF-Connecting-IP') || '?';
    // Raten von Codes ausbremsen: höchstens 20 Fehlversuche je IP in 10 Minuten
    if ((FAILS.get(ip + '|' + Math.floor(Date.now() / 600e3)) || 0) >= 20) return json({ error: 'Zu viele Fehlversuche, bitte später erneut' }, 429);
    // ---- Zugangscodes ----
    const codeKey = c => 'code:' + c;
    const getCode = async c => {
      if (!c || !CODE_RE.test(c)) return null;
      const hit = CODE_CACHE.get(c);
      if (hit && Date.now() - hit.t < 60000) return hit.v;
      const v = await env.SYNC.get(codeKey(c), 'json');
      CODE_CACHE.set(c, { t: Date.now(), v });
      return v;
    };
    if (url.pathname === '/admin/bootstrap' && req.method === 'POST') {
      // nur ein einziges Mal möglich: Merker im Speicher, sonst einmalig die Codes durchsehen
      if (HAS_ADMIN || await env.SYNC.get('meta:admin')) { HAS_ADMIN = true; return json({ error: 'Es gibt schon einen Admin' }, 409); }
      const list = await env.SYNC.list({ prefix: 'code:' });
      for (const k of list.keys) { const v = await env.SYNC.get(k.name, 'json'); if (v?.admin) { HAS_ADMIN = true; await env.SYNC.put('meta:admin', '1'); return json({ error: 'Es gibt schon einen Admin' }, 409); } }
      const body = await req.json().catch(() => ({}));
      const code = newCode(); const v = { name: String(body.name || 'Admin').slice(0, 40), admin: true, active: true, created: Date.now(), lastUsed: 0, hours: 0 };
      await env.SYNC.put(codeKey(code), JSON.stringify(v)); await env.SYNC.put('meta:admin', '1'); HAS_ADMIN = true;
      return json({ code, ...v });
    }
    const access = (req.headers.get('X-Access') || '').trim().toUpperCase();
    const me = await getCode(access);
    if (!me) { bump(FAILS, ip, 600e3); return json({ error: 'Zugangscode fehlt oder ist ungültig', code: 'no_access' }, 401); }
    if (!me.active) return json({ error: 'Zugang gesperrt', code: 'blocked' }, 403);
    // Nutzung grob mitschreiben: höchstens einmal pro Stunde (KV erlaubt im Gratis-Tarif nur 1000 Schreibvorgänge am Tag)
    if (Date.now() - (me.lastUsed || 0) > 3600e3) {
      me.lastUsed = Date.now(); me.hours = (me.hours || 0) + 1;
      CODE_CACHE.set(access, { t: Date.now(), v: me });
      await env.SYNC.put(codeKey(access), JSON.stringify(me));
    }
    if (url.pathname === '/me') return json({ name: me.name, admin: !!me.admin });
    // Problem melden (alle mit Zugang): Text + technische Angaben, 90 Tage aufbewahrt, höchstens 20 je Code und Stunde
    if (url.pathname === '/report' && req.method === 'POST') {
      if (bump(WRITES, 'rep|' + access, 3600e3) > 20) return json({ error: 'Zu viele Meldungen in dieser Stunde' }, 429);
      const body = await req.json().catch(() => ({}));
      const text = String(body.text || '').trim().slice(0, 2000); if (!text) return json({ error: 'Text fehlt' }, 400);
      const id = Date.now().toString(36) + '-' + [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
      await env.SYNC.put('report:' + id, JSON.stringify({ id, t: Date.now(), name: me.name, text, info: String(body.info || '').slice(0, 12000) }), { expirationTtl: 90 * 86400 });
      return json({ ok: true, id });
    }
    if (url.pathname.startsWith('/admin/')) {
      if (!me.admin) return json({ error: 'nur für Admin' }, 403);
      if (url.pathname === '/admin/reports' && req.method === 'GET') {
        const list = await env.SYNC.list({ prefix: 'report:' }); const out = [];
        for (const k of list.keys.slice(-60)) { const v = await env.SYNC.get(k.name, 'json'); if (v) out.push(v); }
        return json(out.sort((a, b) => b.t - a.t));
      }
      if ((m = url.pathname.match(/^\/admin\/reports\/([a-z0-9-]{6,40})$/)) && req.method === 'POST') {
        await env.SYNC.delete('report:' + m[1]); return json({ ok: true });
      }
      if (url.pathname === '/admin/codes' && req.method === 'GET') {
        const list = await env.SYNC.list({ prefix: 'code:' }); const out = [];
        for (const k of list.keys) { const v = await env.SYNC.get(k.name, 'json'); if (v) out.push({ code: k.name.slice(5), ...v }); }
        out.sort((a, b) => (b.admin - a.admin) || (b.created - a.created));
        return json(out);
      }
      if (url.pathname === '/admin/codes' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const name = String(body.name || '').trim().slice(0, 40); if (!name) return json({ error: 'Name fehlt' }, 400);
        const code = newCode(); const v = { name, admin: false, active: true, created: Date.now(), lastUsed: 0, hours: 0 };
        await env.SYNC.put(codeKey(code), JSON.stringify(v));
        return json({ code, ...v });
      }
      if ((m = url.pathname.match(/^\/admin\/codes\/([2-9A-Z-]{14})$/)) && req.method === 'POST' && CODE_RE.test(m[1])) {
        const v = await env.SYNC.get(codeKey(m[1]), 'json'); if (!v) return json({ error: 'unbekannt' }, 404);
        const body = await req.json().catch(() => ({}));
        if (body.delete) { if (v.admin) return json({ error: 'Admin kann nicht gelöscht werden' }, 400); await env.SYNC.delete(codeKey(m[1])); CODE_CACHE.delete(m[1]); return json({ ok: true }); }
        if (typeof body.active === 'boolean' && !v.admin) v.active = body.active;
        if (body.name) v.name = String(body.name).slice(0, 40);
        await env.SYNC.put(codeKey(m[1]), JSON.stringify(v)); CODE_CACHE.delete(m[1]);
        return json({ code: m[1], ...v });
      }
      return json({ error: 'not found' }, 404);
    }

    if (url.pathname === '/tts' && req.method === 'POST') {
      if (!env.AI) return json({ error: 'Workers AI nicht eingerichtet' }, 501);
      let body; try { body = await req.json(); } catch { return json({ error: 'json' }, 400); }
      const text = String(body.text || '').trim();
      if (!text || text.length > 400) return json({ error: 'text' }, 400);
      const speaker = VOICES.has(body.speaker) ? body.speaker : 'thalia';
      const hr = Math.floor(Date.now() / 3600e3), rk = access + '|' + hr, n = (TTS_COUNT.get(rk) || 0) + 1; TTS_COUNT.set(rk, n);
      if (n > 400) return json({ error: 'Zu viele Ansagen in dieser Stunde' }, 429);
      try {
        let out = await env.AI.run('@cf/deepgram/aura-2-en', { text, speaker, encoding: 'mp3' });
        if (out && out.audio && typeof out.audio === 'string') out = Uint8Array.from(atob(out.audio), c => c.charCodeAt(0));
        return new Response(out, { headers: { ...cors, 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=604800' } });
      } catch (e) { console.log('tts', e); return json({ error: 'Sprachausgabe gerade nicht verfügbar' }, 502); }
    }
    if (url.pathname === '/osm' && req.method === 'POST') {
      // OpenStreetMap-Abfrage (Overpass): Speicher → KV (7 Tage, Parkplätze ändern sich selten) → mehrere Server mit Zeitlimit.
      // Antwort wird unverändert weitergereicht (kein Auswerten: 10 ms Rechenzeit im Gratis-Tarif).
      const q = (await req.text()).slice(0, 2000);
      if (!/^\[out:json\]/.test(q)) return json({ error: 'query' }, 400);
      const out = (body, src) => new Response(body.slice(0), { headers: { ...cors, 'Content-Type': 'application/json', 'X-Source': src } });
      const hit = OSM.get(q);
      if (hit && Date.now() - hit.t < 1800e3) return out(hit.body, 'memory');
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(q)))].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
      const kv = env.SYNC ? await env.SYNC.get('osm:' + hash, 'arrayBuffer') : null;
      if (kv) { OSM.set(q, { t: Date.now(), body: kv }); return out(kv, 'kv'); }
      const H = { 'User-Agent': 'g6-routenplaner/1.0 (private EV route planner)', 'Content-Type': 'application/x-www-form-urlencoded' };
      const servers = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter'];
      const tried = [];
      for (let k = 0; k < servers.length; k++) {
        if (k === 3) await new Promise(r => setTimeout(r, 1200));   // kurz warten, dann Hauptserver noch einmal
        try {
          const r = await fetch(servers[k], { method: 'POST', headers: H, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(k === 0 ? 6000 : 7000) });
          const body = await r.arrayBuffer();
          const head = new TextDecoder().decode(body.slice(0, 40));
          if (r.ok && head.trimStart().startsWith('{')) {
            if (OSM.size > 200) OSM.clear();
            OSM.set(q, { t: Date.now(), body });
            if (env.SYNC) ctx?.waitUntil?.(env.SYNC.put('osm:' + hash, body, { expirationTtl: 7 * 86400 }));
            return out(body, servers[k].split('/')[2]);
          }
          tried.push(servers[k].split('/')[2] + ' ' + r.status);
        } catch (e) { tried.push(servers[k].split('/')[2] + ' ' + (e.name === 'TimeoutError' ? 'Zeitlimit' : (e.message || e))); }
      }
      return json({ error: 'OpenStreetMap gerade überlastet', tried }, 503);
    }
    if (url.pathname === '/fx' && req.method === 'GET') {
      // Offizieller Tageskurs der Rumänischen Nationalbank (wird werktags gegen 13 Uhr veröffentlicht)
      if (!FX || Date.now() - FX.t > 3600e3) {
        // 1) BNR-Datei (offiziell zur Weitergabe bereitgestellt), 2) öffentliche JSON-API von cursbnr.ro (BNR-Kurse, ohne Schlüssel)
        const UA = { 'User-Agent': 'g6-routenplaner/1.0 (private EV route planner; daily EUR/RON rate)' }, tried = [];
        try {
          const r = await fetch('https://www.bnr.ro/nbrfxrates.xml', { headers: UA });
          const xml = await r.text();
          const date = (xml.match(/<Cube date="(\d{4}-\d{2}-\d{2})"/) || [])[1];
          const eur = parseFloat((xml.match(/<Rate currency="EUR">([\d.]+)<\/Rate>/) || [])[1]);
          if (date && eur > 1) FX = { t: Date.now(), date, eur, via: 'bnr.ro' }; else tried.push('bnr.ro ' + r.status);
        } catch (e) { tried.push('bnr.ro ' + (e.message || e)); }
        if (!FX || Date.now() - FX.t > 3600e3) {
          try {
            const r = await fetch('https://www.cursbnr.ro/api/v1/rates?currency=EUR', { headers: { ...UA, Accept: 'application/json' } });
            const j = await r.json();
            if (j?.date && j.rates?.EUR > 1) FX = { t: Date.now(), date: j.date, eur: +j.rates.EUR, via: 'cursbnr.ro' }; else tried.push('cursbnr.ro ' + r.status);
          } catch (e) { tried.push('cursbnr.ro ' + (e.message || e)); }
        }
        if (!FX) return json({ error: 'BNR-Kurs nicht erreichbar', tried }, 502);
      }
      return json({ source: 'BNR', via: FX.via, date: FX.date, EUR_RON: FX.eur }, 200, { 'Cache-Control': 'max-age=600' });
    }
    if ((m = url.pathname.match(/^\/amp\/([a-z]{2})$/)) && req.method === 'GET') {
      if (!COUNTRIES.has(m[1])) return json({ error: 'country' }, 400);
      // Pro Land höchstens alle 45 s bei Ampwhere abrufen (so mit Ampwhere vereinbart: 30–60 s), egal wie viele Nutzer fragen.
      // Der Inhalt wird nur als Bytes gehalten, nicht ausgewertet – das bleibt im kostenlosen Tarif (10 ms Rechenzeit).
      // (nur fertige Bytes zwischenspeichern – laufende Abrufe dürfen in Workers nicht zwischen Anfragen geteilt werden)
      let hit = AMP.get(m[1]), res;
      if (hit && Date.now() - hit.t < 45000) res = hit;
      else {
        let r; try { r = await fetch(`https://ampwhere.com/api/locations/${m[1]}`, { headers: { 'Accept': 'application/json', 'User-Agent': 'g6-routenplaner (private, non-commercial)' } }); }
        catch { return json({ error: 'Ampwhere nicht erreichbar' }, 502); }
        if (!r.ok) return json({ error: 'Ampwhere ' + r.status }, 502);
        res = { t: Date.now(), buf: await r.arrayBuffer() }; AMP.set(m[1], res);
      }
      return new Response(res.buf.slice(0), { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=20' } });
    }
    if ((m = url.pathname.match(/^\/sync\/([a-f0-9]{64})$/))) {
      if (!env.SYNC) return json({ error: 'no storage' }, 500);
      if (req.method === 'GET') {
        const v = await env.SYNC.get(m[1]);
        return v ? new Response(v, { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }) : json(null, 404, { 'Cache-Control': 'no-store' });
      }
      if (req.method === 'PUT') {
        const body = await req.text();
        if (body.length > 300000) return json({ error: 'too large' }, 413);
        // KV erlaubt im Gratis-Tarif 1000 Schreibvorgänge am Tag: je Code höchstens 60 pro Stunde
        if (bump(WRITES, access, 3600e3) > 60) return json({ error: 'Zu viele Abgleiche in dieser Stunde' }, 429);
        await env.SYNC.put(m[1], body);
        return json({ ok: true });
      }
    }
    return json({ error: 'not found' }, 404);
  },
};
