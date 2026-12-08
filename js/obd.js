// OBD über Vgate iCar Pro 2S (BLE, ELM327) direkt aus dem Browser des G6.
// PIDs am eigenen G6 MY2025 verifiziert (siehe Projekt-Doku).
const SERVICES = ['e7810a71-73ae-499d-8c15-faa9aef0c3f2', 0x18f0, 0xfff0, 0xffe0];
const enc = new TextEncoder(), dec = new TextDecoder();

const u16 = (v, i = 0) => v[i] * 256 + v[i + 1];
// [Steuergerät, DID, Schlüssel, Umrechnung, Priorität (1 = jede Runde, n = jede n-te Runde)]
const PIDS = [
  ['BMS', '221109', 'soc',     v => u16(v) / 10, 1],
  ['BMS', '221101', 'hvV',     v => u16(v) / 10, 1],
  ['BMS', '221103', 'hvA',     v => u16(v) * 0.5 - 1600, 1],
  ['VCU', '220104', 'speed',   v => u16(v) / 100, 1],
  ['BMS', '221107', 'batTMax', v => v[0] - 40, 6],
  ['BMS', '221108', 'batTMin', v => v[0] - 40, 6],
  ['BMS', '22112D', 'chg',     v => v[0], 3],
  ['VCU', '220101', 'odo',     v => v[0] * 65536 + v[1] * 256 + v[2], 6],
  ['BMS', '22110A', 'soh',     v => u16(v) / 10, 60],
  ['BMS', '221118', 'cltc',    v => u16(v), 12],
  ['VCU', '220328', 'coolant', v => v[0] / 2 - 40, 12],
];
const ECU = { BMS: ['704', '784'], VCU: ['7E0', '7E8'] };

export class OBD extends EventTarget {
  constructor() {
    super();
    this.data = {}; this.connected = false; this.device = null;
    this.busy = false; this.pending = null; this.rx = ''; this.ecu = null; this.round = 0;
    this.lastUpdate = 0;
    // Wachhund: kommen bei „verbunden“ 20 s keine Daten (Funkloch, App im Hintergrund), Verbindung neu aufbauen;
    // beim Zurückkehren in die App sofort prüfen
    setInterval(() => this.watchdog(), 5000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.watchdog(true); });
  }
  watchdog(now = false) {
    if (!this.device || this.userOff) return;   // vom Nutzer getrennt: nicht wieder verbinden
    if (this.connected && this.lastUpdate && Date.now() - this.lastUpdate > (now ? 8000 : 20000)) {
      this.status('Keine Daten vom Adapter – verbinde neu …', 'warn');
      this.connected = false; this.ecu = null; this.stopLoop = true;
      try { this.device.gatt?.disconnect(); } catch {}
      setTimeout(() => this.reconnect(), 1500);
    } else if (!this.connected && now && !this.reconnecting) this.reconnect();
  }
  /** Alter der letzten Werte in Sekunden (null = noch nie) */
  get age() { return this.lastUpdate ? (Date.now() - this.lastUpdate) / 1000 : null; }
  get supported() { return !!navigator.bluetooth; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  status(msg, level = 'info') { this.statusText = msg; this.emit('status', { msg, level }); }

  async connect(pick = true) {
    this.userOff = false;
    if (!this.supported) { this.status('Dieser Browser kann kein Bluetooth.', 'bad'); return false; }
    try {
      let dev = null;
      if (!pick && navigator.bluetooth.getDevices) {
        const list = await navigator.bluetooth.getDevices();
        dev = list.find(d => /vlink|obd|icar|vgate/i.test(d.name || '')) || list[0] || null;
      }
      if (!dev) {
        if (!pick) return false;
        dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
      }
      return await this.attach(dev);
    } catch (e) {
      this.status(e.name === 'NotFoundError' ? 'Keine Auswahl getroffen.' : 'OBD-Fehler: ' + e.message, 'bad');
      return false;
    }
  }
  async attach(dev) {
    if (this.device !== dev) {
      this.device = dev;
      dev.addEventListener('gattserverdisconnected', () => this.onDisconnect());
    }
    this.status('Verbinde mit ' + (dev.name || 'Adapter') + ' …');
    try {
      const server = await dev.gatt.connect();
      let w = null, n = null;
      for (const s of await server.getPrimaryServices()) {
        for (const c of await s.getCharacteristics()) {
          const p = c.properties;
          if (!n && (p.notify || p.indicate)) n = c;
          if (!w && (p.write || p.writeWithoutResponse)) w = c;
        }
        if (w && n) break;
      }
      if (!w || !n) throw new Error('Adapter-Schnittstelle nicht gefunden');
      this.w = w; this.n = n; this.ecu = null; this.rx = '';
      await n.startNotifications();
      if (!n._g6) { n.addEventListener('characteristicvaluechanged', e => this.onData(e)); n._g6 = true; }
      await this.init();
      this.connected = true; this.stopLoop = false;
      this.status('Verbunden mit ' + (dev.name || 'Adapter'), 'ok');
      this.emit('connected', { name: dev.name });
      this.loop();
      return true;
    } catch (e) {
      this.status('OBD-Fehler: ' + e.message, 'bad');
      return false;
    }
  }
  disconnect() { this.stopLoop = true; this.manual = true; this.userOff = true; try { this.device?.gatt?.disconnect(); } catch {} }
  onDisconnect() {
    const was = this.connected;
    this.connected = false; this.ecu = null;
    if (was) { this.status('Adapter getrennt', 'warn'); this.emit('disconnected'); }
    if (!this.manual) setTimeout(() => this.reconnect(), 5000);
    this.manual = false;
  }
  async reconnect() {
    if (this.connected || !this.device || this.reconnecting) return;
    this.reconnecting = true;
    try {
      const ok = await this.attach(this.device);
      if (!ok) setTimeout(() => this.reconnect(), 10000);
    } finally { this.reconnecting = false; }
  }

  onData(ev) {
    this.rx += dec.decode(ev.target.value);
    if (this.rx.includes('>')) {
      const r = this.rx.replace(/>/g, '').replace(/\r/g, '\n').split('\n').map(s => s.trim()).filter(Boolean);
      this.rx = '';
      if (this.pending) { const p = this.pending; this.pending = null; p(r); }
    }
  }
  send(cmd, timeout = 2500) {
    return new Promise(async resolve => {
      const t = setTimeout(() => { this.pending = null; resolve(null); }, timeout);
      this.pending = r => { clearTimeout(t); resolve(r); };
      try {
        const data = enc.encode(cmd + '\r');
        if (this.w.properties.writeWithoutResponse) await this.w.writeValueWithoutResponse(data);
        else await this.w.writeValue(data);
      } catch { clearTimeout(t); this.pending = null; resolve(null); }
    });
  }
  async init() {
    await this.send('ATZ', 5000);
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATM0', 'ATSP6', 'ATAT1', 'ATCAF1', 'ATFCSD300000', 'ATFCSM1']) await this.send(c);
  }
  async select(name) {
    if (this.ecu === name) return;
    const [tx, rx] = ECU[name];
    await this.send('ATSH' + tx); await this.send('ATCRA' + rx); await this.send('ATFCSH' + tx);
    this.ecu = name;
  }
  async read(ecu, did) {
    await this.select(ecu);
    const r = await this.send(did, 2000);
    if (!r) return null;
    const clean = r.map(s => /^[0-9A-F]{3}[0-9A-F]/i.test(s) ? s.slice(3) : s).join('').replace(/\s/g, '').toUpperCase();
    const key = '62' + did.slice(2);
    const i = clean.indexOf(key);
    if (i < 0) return null;
    const hex = clean.slice(i + key.length), v = [];
    for (let j = 0; j + 1 < hex.length && v.length < 16; j += 2) v.push(parseInt(hex.substr(j, 2), 16));
    return v.length ? v : null;
  }
  async loop() {
    this.stopLoop = false;
    let lastT = performance.now();
    while (this.connected && !this.stopLoop) {
      const fresh = {};
      for (const [ecu, did, key, f, prio] of PIDS) {
        if (this.round % prio !== 0) continue;
        const v = await this.read(ecu, did);
        if (v) { try { const x = f(v); if (Number.isFinite(x)) fresh[key] = x; } catch {} }
        if (!this.connected) return;
      }
      this.round++;
      const now = performance.now(), dt = Math.min(now - lastT, 10000) / 3600000; lastT = now;   // nach Lücken nicht hochrechnen
      Object.assign(this.data, fresh);
      if (fresh.hvV != null && fresh.hvA != null) {
        this.data.powerKW = this.data.hvV * this.data.hvA / 1000;   // + = Entladen, − = Laden
        this.data.kWhOut = (this.data.kWhOut || 0) + Math.max(0, this.data.powerKW) * dt;
        this.data.kWhIn = (this.data.kWhIn || 0) + Math.max(0, -this.data.powerKW) * dt;
      }
      if (Object.keys(fresh).length) {
        this.lastUpdate = Date.now();
        this.emit('data', { ...this.data });
      }
      await new Promise(r => setTimeout(r, 500));   // kurze Pause: Live-Werte hinken sonst mehrere Sekunden nach
    }
  }
}

export const obd = new OBD();
