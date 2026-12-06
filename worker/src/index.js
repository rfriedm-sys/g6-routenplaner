// G6 Routenplaner – kleiner privater Server (Cloudflare Worker, kostenloser Tarif)
//  GET  /amp/:cc        Ampwhere-Ladedaten eines Landes (mit Erlaubnis von Ampwhere, nicht kommerziell), durchgereicht
//  GET  /sync/:hash     verschlüsselte Einstellungen lesen
//  PUT  /sync/:hash     verschlüsselte Einstellungen speichern (der Server kann sie nicht lesen)
//  GET  /health
const ALLOWED = ['https://rfriedm-sys.github.io', 'http://localhost:8765'];
const COUNTRIES = new Set(['ro', 'bg', 'gr', 'hu', 'md', 'rs']);

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin',
    };
    const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (url.pathname === '/health') return json({ ok: true, sync: !!env.SYNC });
    // Nur die eigene App darf den Server nutzen (kein offener Proxy)
    if (!ALLOWED.includes(origin)) return json({ error: 'forbidden' }, 403);

    let m;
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
