// Kleine Helfer für Anzeige und Formatierung
export const $ = s => document.querySelector(s);
export const $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const fmtTime = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
export const fmtDur = s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };
export const fmtNum = (x, d = 1) => (x ?? 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
export const eur = x => (x ?? 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
export function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms); }
export function gmaps(p, from) { return `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lon}` : ''}&destination=${p.lat},${p.lon}&travelmode=driving`; }


// Eigene Rückfrage statt confirm()/prompt(): der Browser im Auto unterdrückt Systemdialoge (sie liefern dort sofort „Abbrechen“)
export function ask(text, { ok = null, cancel = null, input = null } = {}) {
  const en = document.documentElement.lang === 'en';
  return new Promise(res => {
    const box = document.createElement('div');
    box.className = 'askBox';
    box.style.cssText = 'position:fixed;inset:0;z-index:4000;background:#000a;display:flex;align-items:center;justify-content:center;padding:20px';
    box.innerHTML = `<div class="card" style="max-width:560px;width:100%"><p style="font-size:17px">${esc(text)}</p>${input != null ? `<input class="mt" style="width:100%" value="${esc(input)}">` : ''}<div class="row mt"><button class="btn primary" data-x="1">${esc(ok || (en ? 'OK' : 'OK'))}</button><button class="btn" data-x="0">${esc(cancel || (en ? 'Cancel' : 'Abbrechen'))}</button></div></div>`;
    const inp = box.querySelector('input');
    const done = v => { box.remove(); res(v); };
    box.querySelectorAll('[data-x]').forEach(b => b.onclick = () => done(b.dataset.x === '1' ? (inp ? inp.value.trim() || null : true) : (inp ? null : false)));
    box.onclick = e => { if (e.target === box) done(inp ? null : false); };
    inp?.addEventListener('keydown', e => { if (e.key === 'Enter') done(inp.value.trim() || null); });
    document.body.appendChild(box); (inp || box.querySelector('[data-x="1"]')).focus();
  });
}
