// Abbiegegrafiken, Wegweiser und Fahrspuren für die Navigationsanzeige (aus TomTom-Anweisungen)
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ANGLE = {
  STRAIGHT: 0, KEEP_STRAIGHT: 0, CONTINUE: 0, DEPART: 0,
  TURN_LEFT: -90, TURN_RIGHT: 90, SHARP_LEFT: -140, SHARP_RIGHT: 140,
  KEEP_LEFT: -30, KEEP_RIGHT: 30, BEAR_LEFT: -40, BEAR_RIGHT: 40,
  MOTORWAY_EXIT_LEFT: -35, MOTORWAY_EXIT_RIGHT: 35, TAKE_EXIT: 35,
  ENTER_MOTORWAY: 25, ENTER_FREEWAY: 25, ENTER_HIGHWAY: 25, TAKE_FERRY: 0,
};

// Pfeil für normales Abbiegen: Stamm von unten zur Mitte, dann im Winkel weiter, mit Spitze
function turnArrow(deg, color = '#fff') {
  const cx = 50, cy = 60, L = Math.abs(deg) > 100 ? 26 : 30, r = deg * Math.PI / 180;
  const ex = cx + Math.sin(r) * L, ey = cy - Math.cos(r) * L;
  const hx = (a, len) => [ex + Math.sin(r + a) * -len, ey - Math.cos(r + a) * -len];
  const [ax, ay] = hx(0.55, 14), [bx, by] = hx(-0.55, 14);
  return `<path d="M${cx} 94 L${cx} ${cy} L${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="${color}" stroke-width="11" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M${ex.toFixed(1)} ${ey.toFixed(1)} L${ax.toFixed(1)} ${ay.toFixed(1)} M${ex.toFixed(1)} ${ey.toFixed(1)} L${bx.toFixed(1)} ${by.toFixed(1)}" stroke="${color}" stroke-width="11" stroke-linecap="round"/>`;
}
function roundabout(deg, exitNo, leftHand = false) {
  // Kreis, Einfahrt von unten, Ausfahrt im Winkel (im Uhrzeigersinn bei Rechtsverkehr gegen den Uhrzeigersinn gefahren)
  const cx = 50, cy = 46, R = 18; deg = deg ?? 90; const r = deg * Math.PI / 180;
  const ox = cx + Math.sin(r) * R, oy = cy - Math.cos(r) * R;
  const ex = cx + Math.sin(r) * (R + 26), ey = cy - Math.cos(r) * (R + 26);
  const hx = (a, len) => [ex + Math.sin(r + a) * -len, ey - Math.cos(r + a) * -len];
  const [ax, ay] = hx(0.6, 12), [bx, by] = hx(-0.6, 12);
  // Bogen von der Einfahrt (unten) bis zur Ausfahrt – Rechtsverkehr: gegen den Uhrzeigersinn
  const start = [cx, cy + R];
  // Rechtsverkehr: gegen den Uhrzeigersinn (von unten über rechts); Linksverkehr umgekehrt
  const distDeg = leftHand ? 180 + deg : 180 - deg;
  const large = distDeg > 180 ? 1 : 0;
  const sweep = leftHand ? 1 : 0;
  return `<circle cx="${cx}" cy="${cy}" r="${R}" stroke="#ffffff55" stroke-width="7" fill="none"/>
    <path d="M${cx} 96 L${start[0]} ${start[1]} A${R} ${R} 0 ${large} ${sweep} ${ox.toFixed(1)} ${oy.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M${ex.toFixed(1)} ${ey.toFixed(1)} L${ax.toFixed(1)} ${ay.toFixed(1)} M${ex.toFixed(1)} ${ey.toFixed(1)} L${bx.toFixed(1)} ${by.toFixed(1)}" stroke="#fff" stroke-width="10" stroke-linecap="round"/>
    ${exitNo ? `<text x="${cx}" y="${cy + 7}" text-anchor="middle" font-size="22" font-weight="800" fill="#fff">${exitNo}</text>` : ''}`;
}
function uturn(left = true) {
  const s = left ? 1 : -1, x0 = 62, x1 = 62 - 26 * s;
  return `<path d="M${x0} 94 L${x0} 40 A${13} ${13} 0 0 ${left ? 0 : 1} ${x1} 40 L${x1} 62" stroke="#fff" stroke-width="11" fill="none" stroke-linecap="round"/>
    <path d="M${x1} 70 L${x1 - 11} 56 M${x1} 70 L${x1 + 11} 56" stroke="#fff" stroke-width="11" stroke-linecap="round"/>`;
}
function flag() {
  return `<path d="M34 94 L34 14" stroke="#fff" stroke-width="7" stroke-linecap="round"/>
    <path d="M34 16 L74 16 L74 46 L34 46 Z" fill="#fff"/><path d="M34 16h10v10h-10zM54 16h10v10h-10zM44 26h10v10h-10zM64 26h10v10h-10zM34 36h10v10h-10zM54 36h10v10h-10z" fill="#111"/>`;
}
function bolt() { return `<path d="M56 8 L28 56 L48 56 L42 92 L72 40 L52 40 Z" fill="#5fc4b8"/>`; }

export function maneuverSVG(i, size = 92) {
  const m = i.man || 'STRAIGHT';
  let body;
  if (/^ARRIVE/.test(m)) body = flag();
  else if (/^WAYPOINT/.test(m)) body = bolt();
  else if (m === 'MAKE_UTURN' || m === 'ROUNDABOUT_BACK') body = uturn(i.side !== 'LEFT');
  else if (/ROUNDABOUT/.test(m) || i.junction === 'ROUNDABOUT') {
    let deg = i.angle;
    if (deg == null) deg = m === 'ROUNDABOUT_LEFT' ? -90 : m === 'ROUNDABOUT_CROSS' ? 0 : 90;
    body = roundabout(deg, i.rbExit, i.side === 'LEFT');
  } else {
    let deg = ANGLE[m];
    if (deg == null) deg = i.angle != null ? Math.max(-150, Math.min(150, i.angle)) : 0;
    body = turnArrow(deg);
  }
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
}

// Straßennummer als Schild (Farbe nach Straßenart)
export function roadShield(num) {
  const n = String(num).trim(); if (!n) return '';
  let bg = '#1f5fb8', fg = '#fff', br = '#fff';
  if (/^E\s?\d/i.test(n)) { bg = '#0f7a3c'; }              // Europastraße: grün
  else if (/^A\s?\d/i.test(n)) { bg = '#0f7a3c'; }         // Autobahn (RO/BG/HU/GR grün)
  else if (/^(DN|B|S|M|R)\s?\d/i.test(n)) { bg = '#d0202a'; } // National-/Bundesstraße: rot
  else if (/^(DJ|L|K)\s?\d/i.test(n)) { bg = '#f2c200'; fg = '#111'; br = '#111'; }
  return `<span class="shield" style="background:${bg};color:${fg};border-color:${br}">${esc(n)}</span>`;
}

// Wegweiser: Ausfahrt, Straßennummern, Zielorte
export function signpost(i) {
  const roads = (i.road || '').split(/[ ,/]+/).filter(Boolean);
  const dest = i.sign || '';
  if (!roads.length && !dest && !i.exit) return '';
  if (!dest && !i.exit) return `<div class="roadsOnly">${roads.map(roadShield).join('')}</div>`;
  const motorway = roads.some(r => /^A\s?\d/i.test(r)) || /MOTORWAY|EXIT|FREEWAY/.test(i.man || '');
  return `<div class="signpost ${motorway ? 'mw' : ''}">
    ${i.exit ? `<span class="exitno">Ausfahrt ${esc(i.exit)}</span>` : ''}
    ${roads.map(roadShield).join('')}
    ${dest ? `<span class="dest">${esc(dest)}</span>` : (i.street ? `<span class="dest">${esc(i.street)}</span>` : '')}
  </div>`;
}

// Fahrspuren: Pfeil je Spur, empfohlene Spuren hervorgehoben
const LANE_DEG = { STRAIGHT: 0, SLIGHT_RIGHT: 35, RIGHT: 80, SHARP_RIGHT: 130, SLIGHT_LEFT: -35, LEFT: -80, SHARP_LEFT: -130, U_TURN_LEFT: 'UL', U_TURN_RIGHT: 'UR' };
export function lanesHTML(lanes) {
  if (!lanes?.length) return '';
  return `<div class="lanes">${lanes.map(l => {
    const on = !!l.follow;
    const dirs = l.dirs?.length ? l.dirs : ['STRAIGHT'];
    const paths = dirs.map(d => {
      const deg = LANE_DEG[d];
      if (deg === 'UL' || deg === 'UR') return uturn(deg === 'UL');
      const isFollow = on && d === l.follow;
      return turnArrow(deg ?? 0, on ? (isFollow ? '#fff' : '#ffffff80') : '#ffffff70');
    }).join('');
    return `<div class="lane ${on ? 'on' : ''}"><svg viewBox="0 0 100 100" width="34" height="34">${paths}</svg></div>`;
  }).join('')}</div>`;
}
