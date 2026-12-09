// Eigene Auswahllisten und Kalender im App-Design.
// Die Standardfenster des Browsers (Dropdown-Liste, Datumsauswahl) lassen sich im Auto-Chrome nicht gestalten
// und sind dort winzig. Darum: Antippen eines <select> oder Datumsfelds abfangen und ein eigenes Fenster zeigen.
// Das Element selbst bleibt die Datenquelle – Wert setzen, dann „input“ und „change“ auslösen wie bisher.
// Mit der Tastatur (Tab) kann man weiterhin direkt tippen.
import { S } from './store.js';

const en = () => S.uiLang === 'en';
const loc = () => (en() ? 'en-GB' : 'de-DE');
let open = null;   // { el, box, close }

function closeOpen() { if (open) { open.close(); open = null; } }
function fire(el) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }

function backdrop(onClose) {
  const bd = document.createElement('div'); bd.className = 'ctlBackdrop'; const t0 = Date.now();
  // Tipper direkt nach dem Öffnen ignorieren (nachgeschobene Klicks auf Touchscreens)
  bd.addEventListener('click', e => { if (Date.now() - t0 < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
  bd.addEventListener('pointerdown', e => { if (e.target === bd && Date.now() - t0 > 350) { e.preventDefault(); onClose(); } });
  document.body.appendChild(bd); return bd;
}
function place(box, el) {
  // unter dem Feld, sonst darüber; nie aus dem Bild
  const r = el.getBoundingClientRect(), vw = innerWidth, vh = innerHeight, m = 8;
  const w = Math.max(r.width, box.offsetWidth); box.style.minWidth = Math.min(w, vw - 2 * m) + 'px';
  const bw = box.offsetWidth, bh = box.offsetHeight;
  let left = Math.min(Math.max(m, r.left), vw - bw - m);
  let top = r.bottom + 6; if (top + bh > vh - m) top = Math.max(m, r.top - bh - 6);
  if (top + bh > vh - m) top = Math.max(m, (vh - bh) / 2);
  box.style.left = left + 'px'; box.style.top = top + 'px';
}

// ---------------- Auswahlliste ----------------
function openSelect(sel) {
  closeOpen();
  const bd = backdrop(() => closeOpen());
  const box = document.createElement('div'); box.className = 'ctlPop ctlList'; box.setAttribute('role', 'listbox');
  const opts = [...sel.options];
  box.innerHTML = opts.map((o, i) => o.disabled && o.value === '' && o.hidden ? '' :
    `<button type="button" role="option" data-i="${i}" class="${i === sel.selectedIndex ? 'on' : ''}" ${o.disabled ? 'disabled' : ''}>${o.textContent.replace(/</g, '&lt;')}</button>`).join('');
  bd.appendChild(box); place(box, sel);
  box.querySelector('.on')?.scrollIntoView({ block: 'center' });
  box.addEventListener('click', e => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const i = +b.dataset.i; closeOpen();
    if (i !== sel.selectedIndex) { sel.selectedIndex = i; fire(sel); }
  });
  open = { el: sel, close: () => bd.remove() };
}

// ---------------- Kalender ----------------
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = v => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0)) : null; };

function openDate(inp) {
  closeOpen();
  const withTime = inp.type === 'datetime-local';
  const cur = parse(inp.value), today = new Date();
  const min = parse(inp.min), max = parse(inp.max);
  let view = new Date((cur || today).getFullYear(), (cur || today).getMonth(), 1);
  let pick = cur ? new Date(cur) : null;
  let hh = cur ? cur.getHours() : today.getHours(), mm = cur ? cur.getMinutes() - cur.getMinutes() % 5 : Math.ceil(today.getMinutes() / 5) * 5 % 60;
  const bd = backdrop(() => closeOpen());
  const box = document.createElement('div'); box.className = 'ctlPop ctlCal';
  bd.appendChild(box);
  const dayOk = d => (!min || iso(d) >= iso(min)) && (!max || iso(d) <= iso(max));
  const wd = [...Array(7)].map((_, i) => new Intl.DateTimeFormat(loc(), { weekday: 'short' }).format(new Date(2024, 0, 1 + i)).replace('.', ''));
  const render = () => {
    const first = (view.getDay() + 6) % 7, days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    let cells = '';
    for (let i = 0; i < first; i++) cells += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const dt = new Date(view.getFullYear(), view.getMonth(), d);
      const cls = [pick && iso(dt) === iso(pick) ? 'on' : '', iso(dt) === iso(today) ? 'today' : ''].join(' ');
      cells += `<button type="button" data-d="${d}" class="${cls}" ${dayOk(dt) ? '' : 'disabled'}>${d}</button>`;
    }
    box.innerHTML = `
      <div class="calHead">
        <button type="button" data-nav="-12" aria-label="${en() ? 'Previous year' : 'Jahr zurück'}">«</button>
        <button type="button" data-nav="-1" aria-label="${en() ? 'Previous month' : 'Monat zurück'}">‹</button>
        <b>${new Intl.DateTimeFormat(loc(), { month: 'long', year: 'numeric' }).format(view)}</b>
        <button type="button" data-nav="1" aria-label="${en() ? 'Next month' : 'Monat vor'}">›</button>
        <button type="button" data-nav="12" aria-label="${en() ? 'Next year' : 'Jahr vor'}">»</button>
      </div>
      <div class="calWd">${wd.map(w => `<span>${w}</span>`).join('')}</div>
      <div class="calGrid">${cells}</div>
      ${withTime ? `<div class="calTime"><span>${en() ? 'Time' : 'Uhrzeit'}</span>
        <button type="button" data-t="h-">−</button><b>${pad(hh)}</b><button type="button" data-t="h+">+</button>
        <span class="sep">:</span>
        <button type="button" data-t="m-">−</button><b>${pad(mm)}</b><button type="button" data-t="m+">+</button></div>` : ''}
      <div class="calFoot">
        <button type="button" class="btn" data-a="today">${en() ? 'Today' : 'Heute'}</button>
        ${inp.required || withTime ? '' : `<button type="button" class="btn" data-a="clear">${en() ? 'Clear' : 'Leeren'}</button>`}
        <span style="flex:1"></span>
        <button type="button" class="btn" data-a="cancel">${en() ? 'Cancel' : 'Abbrechen'}</button>
        ${withTime ? `<button type="button" class="btn primary" data-a="ok">${en() ? 'Apply' : 'Übernehmen'}</button>` : ''}
      </div>`;
  };
  const commit = () => {
    if (!pick) return;
    const v = withTime ? `${iso(pick)}T${pad(hh)}:${pad(mm)}` : iso(pick);
    closeOpen(); if (inp.value !== v) { inp.value = v; fire(inp); }
  };
  render(); place(box, inp);
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.nav) { view = new Date(view.getFullYear(), view.getMonth() + +b.dataset.nav, 1); render(); return; }
    if (b.dataset.d) {
      pick = new Date(view.getFullYear(), view.getMonth(), +b.dataset.d, hh, mm);
      if (withTime) render(); else commit();
      return;
    }
    if (b.dataset.t) {
      const t = b.dataset.t;
      if (t === 'h+') hh = (hh + 1) % 24; if (t === 'h-') hh = (hh + 23) % 24;
      if (t === 'm+') mm = (mm + 5) % 60; if (t === 'm-') mm = (mm + 55) % 60;
      if (!pick) pick = new Date(today);
      render(); return;
    }
    const a = b.dataset.a;
    if (a === 'cancel') closeOpen();
    else if (a === 'clear') { closeOpen(); if (inp.value) { inp.value = ''; fire(inp); } }
    else if (a === 'today') { pick = new Date(today); view = new Date(today.getFullYear(), today.getMonth(), 1); if (withTime) { hh = today.getHours(); mm = Math.ceil(today.getMinutes() / 5) * 5 % 60; render(); } else if (dayOk(today)) commit(); else render(); }
    else if (a === 'ok') commit();
  });
  open = { el: inp, close: () => bd.remove() };
}

// ---------------- Abfangen ----------------
const isDate = el => el?.matches?.('input[type=date],input[type=datetime-local]') && !el.disabled && !el.readOnly && !el.dataset.native;
const isSel = el => el?.matches?.('select') && !el.disabled && !el.multiple && !el.dataset.native;
// Aufsetzen des Fingers: nur das Browser-Fenster verhindern. Öffnen erst beim fertigen Antippen („click“) –
// sonst landet der nachgeschobene Klick im gerade geöffneten Fenster (z. B. auf „Leeren“).
document.addEventListener('pointerdown', e => { if (e.button <= 0 && (isSel(e.target) || isDate(e.target))) e.preventDefault(); }, true);
document.addEventListener('mousedown', e => { if (isSel(e.target) || isDate(e.target)) e.preventDefault(); }, true);
document.addEventListener('click', e => {
  const el = e.target;
  if (isSel(el)) { e.preventDefault(); openSelect(el); }
  else if (isDate(el)) { e.preventDefault(); el.blur(); openDate(el); }
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && open) { e.preventDefault(); closeOpen(); return; }
  const el = e.target;
  // Tastatur: Liste mit Leertaste/Enter/Alt+↓ öffnen; Datum bleibt tippbar, Kalender mit Alt+↓ oder F4
  if (isSel(el) && (e.key === ' ' || e.key === 'Enter' || (e.altKey && e.key === 'ArrowDown') || e.key === 'F4')) { e.preventDefault(); openSelect(el); }
  else if (isDate(el) && ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4')) { e.preventDefault(); openDate(el); }
}, true);
addEventListener('resize', closeOpen);
export { openSelect, openDate };
