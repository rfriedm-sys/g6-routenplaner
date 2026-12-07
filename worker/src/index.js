// G6 Routenplaner – kleiner privater Server (Cloudflare Worker, kostenloser Tarif)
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
const CODE_CACHE = new Map(), TTS_COUNT = new Map();   // kurzer Zwischenspeicher je Server-Instanz, spart KV-Lesezugriffe
// Lesbare Codes ohne verwechselbare Zeichen (kein 0/O, 1/I/L), z. B. 7KQF-M3XT-9PRA
function newCode() {
  const A = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', b = crypto.getRandomValues(new Uint8Array(12));
  const s = [...b].map(x => A[x % A.length]).join('');
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
}
const VOICES = new Set(['thalia', 'luna', 'helena', 'athena', 'asteria', 'orion', 'arcas', 'apollo', 'zeus', 'hermes', 'aurora', 'iris', 'delia', 'cora', 'draco', 'jupiter']);

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Access', 'Vary': 'Origin',
    };
    const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (url.pathname === '/health') return json({ ok: true, sync: !!env.SYNC, tts: !!env.AI });
    // Nur die eigene App darf den Server nutzen (kein offener Proxy)
    if (!ALLOWED.includes(origin)) return json({ error: 'forbidden' }, 403);

    let m;
    // ---- Zugangscodes ----
    const codeKey = c => 'code:' + c;
    const getCode = async c => {
      if (!c || !/^[A-Z0-9-]{8,32}$/.test(c)) return null;
      const hit = CODE_CACHE.get(c);
      if (hit && Date.now() - hit.t < 60000) return hit.v;
      const v = await env.SYNC.get(codeKey(c), 'json');
      CODE_CACHE.set(c, { t: Date.now(), v });
      return v;
    };
    if (url.pathname === '/admin/bootstrap' && req.method === 'POST') {
      const list = await env.SYNC.list({ prefix: 'code:' });
      for (const k of list.keys) { const v = await env.SYNC.get(k.name, 'json'); if (v?.admin) return json({ error: 'Es gibt schon einen Admin' }, 409); }
      const body = await req.json().catch(() => ({}));
      const code = newCode(); const v = { name: String(body.name || 'Admin').slice(0, 40), admin: true, active: true, created: Date.now(), lastUsed: 0, hours: 0 };
      await env.SYNC.put(codeKey(code), JSON.stringify(v));
      return json({ code, ...v });
    }
    const access = (req.headers.get('X-Access') || '').trim().toUpperCase();
    const me = await getCode(access);
    if (!me) return json({ error: 'Zugangscode fehlt oder ist ungültig', code: 'no_access' }, 401);
    if (!me.active) return json({ error: 'Zugang gesperrt', code: 'blocked' }, 403);
    // Nutzung grob mitschreiben: höchstens einmal pro Stunde (KV erlaubt im Gratis-Tarif nur 1000 Schreibvorgänge am Tag)
    if (Date.now() - (me.lastUsed || 0) > 3600e3) {
      me.lastUsed = Date.now(); me.hours = (me.hours || 0) + 1;
      CODE_CACHE.set(access, { t: Date.now(), v: me });
      await env.SYNC.put(codeKey(access), JSON.stringify(me));
    }
    if (url.pathname === '/me') return json({ name: me.name, admin: !!me.admin });
    if (url.pathname.startsWith('/admin/')) {
      if (!me.admin) return json({ error: 'nur für Admin' }, 403);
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
      if ((m = url.pathname.match(/^\/admin\/codes\/([A-Z0-9-]{8,32})$/)) && req.method === 'POST') {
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
      } catch (e) { return json({ error: String(e.message || e) }, 502); }
    }
    if ((m = url.pathname.match(/^\/amp\/([a-z]{2})$/)) && req.method === 'GET') {
      if (!COUNTRIES.has(m[1])) return json({ error: 'country' }, 400);
      const r = await fetch(`https://ampwhere.com/api/locations/${m[1]}`, {
        headers: { 'Accept': 'application/json', 'User-Agent': 'g6-routenplaner (private, non-commercial)' },
      });
      // Körper unverändert durchreichen – kein Auslesen, damit der kostenlose Tarif (10 ms Rechenzeit) reicht
      return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=20' } });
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
        await env.SYNC.put(m[1], body);
        return json({ ok: true });
      }
    }
    return json({ error: 'not found' }, 404);
  },
};
