// OBD über Vgate iCar Pro 2S (BLE, ELM327) direkt aus dem Browser des G6.
// PIDs am eigenen G6 MY2025 verifiziert (siehe Projekt-Doku).
const SERVICES = ['e7810a71-73ae-499d-8c15-faa9aef0c3f2', 0x18f0, 0xfff0, 0xffe0];
import { S } from './store.js';
const T = (de, en) => (S.uiLang === 'en' ? en : de);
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
    // Verbindungsprotokoll für die Fehlersuche (bleibt im Gerät, wird mit dem Abgleich zum Mac übertragen)
    try { this.diag = JSON.parse(localStorage.getItem('g6rp.obdDiag') || '[]'); } catch { this.diag = []; }
    this.log('app', 'Seite geladen · ' + (document.querySelector('#ver')?.textContent || ''));
    for (const ev of ['pagehide', 'pageshow', 'freeze', 'resume', 'online', 'offline']) addEventListener(ev, () => this.log(ev), { capture: true });
    document.addEventListener('visibilitychange', () => this.log('sichtbar', document.visibilityState));
    // Wachhund: kommen bei „verbunden“ 20 s keine Daten (Funkloch, App im Hintergrund), Verbindung neu aufbauen;
    // beim Zurückkehren in die App sofort prüfen
    setInterval(() => this.watchdog(), 5000);
    // Nur EIN Fenster/Tab darf den Adapter abfragen. Laufen zwei (z. B. alter Tab im Auto-Browser), teilen sie sich
    // dieselbe Bluetooth-Verbindung, die Antworten landen im falschen Tab – der Adapter blinkt, aber es kommen keine Werte.
    try {
      this.bc = new BroadcastChannel('g6rp-obd');
      this.bc.onmessage = e => {
        if (e.data === 'claim' && (this.connected || this.attaching)) {
          this.gen = (this.gen || 0) + 1; this.stopLoop = true; this.connected = false; this.userOff = true;
          this.status(T('OBD läuft in einem anderen Tab', 'OBD is running in another tab'), 'warn');
        }
      };
    } catch {}
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { this.visibleAt = Date.now(); this.watchdog(true); } });
  }
  watchdog(now = false) {
    if (!this.device || this.userOff) return;   // vom Nutzer getrennt: nicht wieder verbinden
    // Bezug: letzte Daten, aber frühestens der Verbindungsaufbau – sonst trennt der Wachhund eine frische Verbindung
    // sofort wieder, weil die alten Werte (z. B. von vor dem Laden) „zu alt“ sind (Dauerschleife ohne Daten)
    // Im Hintergrund (Radio, CarPlay, Telefonat) liefert der Browser keine Bluetooth-Daten – das ist kein Fehler.
    // WICHTIG: die Verbindung NIE selbst trennen. Das Protokoll zeigt: Nach einem eigenen Trennen + Neuverbinden
    // scheitern im Auto-Browser alle Bluetooth-Befehle („GATT operation failed“), bis zum Soft-Reset.
    if (document.visibilityState !== 'visible') return;
    const ref = Math.max(this.lastUpdate || 0, this.connectedAt || 0, this.visibleAt || 0);
    if (this.connected && ref && Date.now() - ref > 20000 && !this.reiniting) {
      this.log('wachhund', 'keine Daten seit ' + Math.round((Date.now() - ref) / 1000) + ' s – Adapter neu initialisieren (ohne Trennen)');
      this.status(T('Keine Werte – Adapter wird neu gestartet …', 'No values – restarting adapter …'), 'warn');
      this.needInit = true; this.visibleAt = Date.now();
    } else if (!this.connected && now && !this.reconnecting) this.reconnect();
  }
  /** Alter der letzten Werte in Sekunden (null = noch nie) */
  /** Ladestand nur, wenn er frisch ist (höchstens 2 min alt) – alte Werte (z. B. vor dem Laden) nie zum Planen nehmen */
  get freshSoc() { return this.data.soc != null && this.age != null && this.age < 120 ? this.data.soc : null; }
  log(ev, info = '') {
    const e = { t: Date.now(), ev, i: String(info ?? '').slice(0, 140), c: this.connected ? 1 : 0 };
    this.diag.push(e); if (this.diag.length > 500) this.diag.splice(0, this.diag.length - 500);
    clearTimeout(this.diagT); this.diagT = setTimeout(() => { try { localStorage.setItem('g6rp.obdDiag', JSON.stringify(this.diag)); } catch {} this.emit('diag'); }, 1500);
  }
  get age() { return this.lastUpdate ? (Date.now() - this.lastUpdate) / 1000 : null; }
  get supported() { return !!navigator.bluetooth; }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  status(msg, level = 'info') { if (msg !== this.statusText) this.log('status', msg); this.statusText = msg; this.emit('status', { msg, level }); }

  async connect(pick = true) {
    this.userOff = false;
    this.log('connect', pick ? 'von Hand' : 'automatisch');
    if (!this.supported) { this.status(T('Dieser Browser kann kein Bluetooth.', 'This browser has no Bluetooth.'), 'bad'); return false; }
    try {
      let dev = null;
      // Auch beim Tippen auf „OBD verbinden“ zuerst den bekannten Adapter versuchen – ohne die Geräteliste von Chrome
      // (die ist im Dunkelmodus kaum lesbar). Nur wenn das scheitert, die Liste zeigen.
      if (pick && navigator.bluetooth.getDevices && !this.forcePick) {
        const list = await navigator.bluetooth.getDevices().catch(e => { this.log('getDevices-Fehler', e.name + ' ' + e.message); return []; });
        this.log('getDevices', list.map(d => d.name || d.id).join(', ') || 'keine');
        const known = list.find(d => /vlink|obd|icar|vgate/i.test(d.name || ''));
        if (known) {
          if (await this.attach(known)) return true;
          // Die Geräteliste darf Chrome nur direkt nach einem Tipp öffnen – darum beim nächsten Tipp
          this.forcePick = true;
          this.status(T('Adapter nicht erreichbar (Zündung an?). Nochmal tippen zeigt die Geräteliste.', 'Adapter not reachable (ignition on?). Tap again to show the device list.'), 'bad');
          return false;
        }
      }
      this.forcePick = false;
      if (!pick && navigator.bluetooth.getDevices) {
        const list = await navigator.bluetooth.getDevices().catch(e => { this.log('getDevices-Fehler', e.name + ' ' + e.message); return []; });
        this.log('getDevices', list.map(d => d.name || d.id).join(', ') || 'keine (Browser hat die Freigabe vergessen?)');
        dev = list.find(d => /vlink|obd|icar|vgate/i.test(d.name || '')) || list[0] || null;
      }
      if (!dev) {
        if (!pick) return false;
        dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
      }
      return await this.attach(dev);
    } catch (e) {
      this.log('connect-Fehler', e.name + ' ' + e.message);
      this.status(e.name === 'NotFoundError' ? T('Keine Auswahl getroffen.', 'Nothing selected.') : T('OBD-Fehler: ', 'OBD error: ') + e.message, 'bad');
      return false;
    }
  }
  async attach(dev) {
    if (this.attaching) { this.log('attach', 'läuft schon'); return false; }
    this.attaching = true;
    try { return await this.attachInner(dev); } finally { this.attaching = false; }
  }
  async attachInner(dev) {
    // Eine alte Abfrage-Schleife (vor dem Neuverbinden) muss sicher enden – liefen zwei Schleifen gleichzeitig,
    // vermischten sich Befehle und Antworten und es kamen nie Werte („Verbunden“, aber keine Daten)
    const gen = this.gen = (this.gen || 0) + 1;
    try { this.bc?.postMessage('claim'); } catch {}
    this.stopLoop = true;
    if (this.pending) { const p = this.pending; this.pending = null; p(null); }
    if (this.device !== dev) {
      this.device = dev;
      dev.addEventListener('gattserverdisconnected', () => this.onDisconnect());
    }
    this.status(T('Verbinde mit ', 'Connecting to ') + (dev.name || 'Adapter') + ' …');
    try {
      // Eine alte, „hängende“ Verbindung (z. B. nach dem Abschließen: Auto schläft, Adapter geht in den Ruhemodus)
      // meldet sich weiter als verbunden, liefert aber nichts mehr. Darum vor jedem Aufbau sauber trennen.
      this.log('attach', (dev.name || dev.id) + (dev.gatt?.connected ? ' (alte Verbindung offen)' : ''));
      if (dev.gatt?.connected) { this.manual = true; try { dev.gatt.disconnect(); } catch {} await new Promise(r => setTimeout(r, 800)); this.manual = false; }
      let server;
      try { server = await this.gattConnect(dev); }
      catch (e) {
        this.log('gatt-Fehler', e.name + ' ' + e.message);
        // Adapter nicht in Reichweite / schläft: auf sein Funksignal warten (wo der Browser das kann), dann nochmal
        if (dev.watchAdvertisements && await this.waitAdvert(dev, 10000)) server = await this.gattConnect(dev);
        else throw e;
      }
      this.log('gatt', 'verbunden');
      // Sende- und Empfangskanal immer aus DEMSELBEN Dienst nehmen (vLink-Dienst zuerst, dann 0x18F0 usw.)
      // und prüfen, ob der Adapter antwortet – sonst den nächsten Dienst versuchen
      const svcs = await server.getPrimaryServices();
      this.log('dienste', svcs.map(x => (x.uuid || '').slice(4, 8)).join(','));
      const rank = sv => { const i = SERVICES.findIndex(x => typeof x === 'number' ? (sv.uuid || '').startsWith('0000' + x.toString(16).padStart(4, '0')) : sv.uuid === x); return i < 0 ? 99 : i; };
      svcs.sort((a, b) => rank(a) - rank(b));
      let ok = false, found = false;
      // Unter Linux/BlueZ schlagen Befehle direkt nach dem Verbinden oft fehl („GATT operation failed“), bis der Stack
      // die Verbindung fertig aufgebaut hat – kurz warten und je Dienst bis zu dreimal versuchen
      await new Promise(r => setTimeout(r, 1200));
      for (const sv of svcs) {
        let w = null, n = null;
        for (const c of await sv.getCharacteristics().catch(() => [])) {
          const p = c.properties;
          if (!n && (p.notify || p.indicate)) n = c;
          if (!w && (p.write || p.writeWithoutResponse)) w = c;
        }
        if (!w || !n) continue;
        found = true;
        this.w = w; this.n = n; this.ecu = null; this.rx = ''; this.pending = null;
        // Benachrichtigungen erst ab-, dann wieder anmelden: Der Bluetooth-Stack unter Linux (BlueZ, auch im Auto-Browser)
        // merkt sich nach einem Schlaf/Neuverbinden „ist angemeldet“, schreibt die Anmeldung aber nicht neu zum Adapter –
        // dann sendet der Adapter seine Antworten ins Leere („Adapter antwortet nicht“)
        if (!n._g6) { n.addEventListener('characteristicvaluechanged', e => this.onData(e)); n._g6 = true; }
        const name = (sv.uuid || '').slice(4, 8);
        for (let k = 1; k <= 3 && !ok; k++) {
          if (dev.gatt.connected === false) { this.log('gatt', 'Verbindung weg vor Versuch ' + k); break; }
          try { await n.stopNotifications(); } catch {}
          await new Promise(r => setTimeout(r, 300));
          try { await n.startNotifications(); }
          catch (e) { this.log('notify-Fehler', `${name} Versuch ${k}: ${e.name} ${e.message}`); await new Promise(r => setTimeout(r, 1500 * k)); continue; }
          this.writeErr = null;
          if (await this.init()) { ok = true; break; }
          this.log('init', `keine Antwort über ${name} (Versuch ${k})${this.writeErr ? ' – Schreibfehler: ' + this.writeErr : ''}`);
          await new Promise(r => setTimeout(r, 1500 * k));
        }
        if (ok) break;
      }
      if (!found) throw new Error(T('Adapter-Schnittstelle nicht gefunden', 'Adapter interface not found'));
      if (!ok) throw new Error(T('Adapter antwortet nicht – Auto schläft? Tür öffnen oder Bremse treten; die App verbindet dann von selbst. Hilft das nicht: Infotainment-Soft-Reset.', 'Adapter does not answer – car asleep? Open a door or press the brake; the app then reconnects by itself. If not: infotainment soft reset.'));
      // nach dem Neuverbinden alles sofort frisch lesen; alter Kilometerstand darf nicht als neuer gelten
      this.round = 0; delete this.data.odo; this.fails = 0;
      this.connected = true; this.stopLoop = false; this.connectedAt = Date.now(); this.gotData = false;
      this.status(T('Verbunden mit ', 'Connected to ') + (dev.name || 'Adapter') + T(' – warte auf Werte …', ' – waiting for values …'), 'warn');
      this.log('verbunden', dev.name);
      this.emit('connected', { name: dev.name });
      this.loop(gen);
      return true;
    } catch (e) {
      // gescheiterten Aufbau wieder ganz abbauen, damit der nächste Versuch frisch beginnt
      this.manual = true; try { dev.gatt?.disconnect(); } catch {} setTimeout(() => { this.manual = false; }, 500);
      this.fails = (this.fails || 0) + 1;
      this.log('fehlgeschlagen', `${this.fails}. Versuch: ${e.name || ''} ${e.message}`);
      // Im Protokoll klappte danach das Verbinden über die Geräteliste (frisches Geräte-Objekt) – beim nächsten Tipp direkt anbieten
      if (this.fails >= 2) this.forcePick = true;
      this.status(this.fails >= 2
        ? T('OBD hängt: Tippe auf „OBD verbinden“ und wähle IOS-Vlink in der Liste. Bleibt die Liste leer: Infotainment-Soft-Reset.', 'OBD stuck: tap “Connect OBD” and pick IOS-Vlink in the list. If the list stays empty: infotainment soft reset.')
        : T('OBD-Fehler: ', 'OBD error: ') + e.message, 'bad');
      return false;
    }
  }
  // gatt.connect mit Zeitlimit: hängt sonst minutenlang, wenn der Adapter schläft
  gattConnect(dev) {
    return Promise.race([dev.gatt.connect(), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(T('Zeitüberschreitung beim Verbinden', 'Connection timeout')), { name: 'TimeoutError' })), 15000))]);
  }
  waitAdvert(dev, ms) {
    return new Promise(res => {
      let done = false;
      const end = ok => { if (done) return; done = true; dev.removeEventListener('advertisementreceived', on); try { ctl.abort(); } catch {} this.log('funksignal', ok ? 'empfangen' : 'keins in ' + ms / 1000 + ' s'); res(ok); };
      const on = () => end(true), ctl = new AbortController();
      dev.addEventListener('advertisementreceived', on);
      dev.watchAdvertisements({ signal: ctl.signal }).catch(e => { this.log('funksignal', 'nicht möglich: ' + e.message); end(false); });
      setTimeout(() => end(false), ms);
    });
  }
  disconnect() { this.log('trennen', 'von Hand'); this.stopLoop = true; this.manual = true; this.userOff = true; try { this.device?.gatt?.disconnect(); } catch {} }
  onDisconnect() {
    const was = this.connected;
    this.log('getrennt', (this.manual ? 'gewollt' : 'vom Gerät/Browser') + (was ? ', war verbunden' : ''));
    this.connected = false; this.ecu = null;
    if (was) { this.status(T('Adapter getrennt', 'Adapter disconnected'), 'warn'); this.emit('disconnected'); }
    if (!this.manual) setTimeout(() => this.reconnect(), 5000);
    this.manual = false;
  }
  async reconnect() {
    if (this.connected || !this.device || this.reconnecting) return;
    this.reconnecting = true;
    try {
      // frisches Geräte-Objekt holen – das alte kann nach einem Neustart des Adapters/Browsers ungültig sein
      let dev = this.device;
      try { const list = await navigator.bluetooth.getDevices(); dev = list.find(d => d.id === dev.id) || list.find(d => /vlink|obd|icar|vgate/i.test(d.name || '')) || dev; } catch {}
      this.log('reconnect', dev === this.device ? 'gleiches Gerät' : 'neues Geräte-Objekt');
      const ok = await this.attach(dev);
      if (!ok && !this.userOff) setTimeout(() => this.reconnect(), document.visibilityState === 'visible' && (this.fails || 0) < 3 ? 10000 : 30000);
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
  send(cmd, timeout = 2500, gen = null) {
    return new Promise(async resolve => {
      if (gen != null && gen !== this.gen) return resolve(null);   // Befehl einer alten Schleife: nicht mehr senden
      const t = setTimeout(() => { this.pending = null; resolve(null); }, timeout);
      this.pending = r => { clearTimeout(t); resolve(r); };
      try {
        const data = enc.encode(cmd + '\r');
        if (this.w.properties.writeWithoutResponse) await this.w.writeValueWithoutResponse(data);
        else await this.w.writeValue(data);
      } catch (e) { this.writeErr = (e.name || '') + ' ' + (e.message || ''); clearTimeout(t); this.pending = null; resolve(null); }
    });
  }
  /** true, wenn der Adapter antwortet */
  async init() {
    let r = await this.send('ATZ', 5000);
    if (!r) { this.rx = ''; r = await this.send('ATI', 2500); }   // manche Adapter schlucken das erste Kommando nach dem Verbinden
    if (!r) return false;
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATM0', 'ATSP6', 'ATAT1', 'ATCAF1', 'ATFCSD300000', 'ATFCSM1']) await this.send(c);
    return true;
  }
  async select(name, gen = null) {
    if (this.ecu === name) return;
    const [tx, rx] = ECU[name];
    await this.send('ATSH' + tx, 2500, gen); await this.send('ATCRA' + rx, 2500, gen); await this.send('ATFCSH' + tx, 2500, gen);
    if (gen != null && gen !== this.gen) return;
    this.ecu = name;
  }
  async read(ecu, did, gen = null) {
    await this.select(ecu, gen);
    const r = await this.send(did, 2000, gen);
    this.lastResp = r ? r.join(' ').slice(0, 40) : T('keine Antwort', 'no reply');   // für die Fehlersuche (Einstellungen → Fahrzeug)
    if (!r) return null;
    const clean = r.map(s => /^[0-9A-F]{3}[0-9A-F]/i.test(s) ? s.slice(3) : s).join('').replace(/\s/g, '').toUpperCase();
    const key = '62' + did.slice(2);
    const i = clean.indexOf(key);
    if (i < 0) return null;
    const hex = clean.slice(i + key.length), v = [];
    for (let j = 0; j + 1 < hex.length && v.length < 16; j += 2) v.push(parseInt(hex.substr(j, 2), 16));
    return v.length ? v : null;
  }
  async loop(gen = this.gen) {
    this.stopLoop = false;
    let lastT = performance.now(), empty = 0;
    while (this.connected && !this.stopLoop && gen === this.gen) {
      // App im Hintergrund (CarPlay, Radio, anderes Navi): weiter abfragen, damit die Fahrt aufgezeichnet wird.
      // Kommt dort nichts an, ist das kein Fehler – kein Neustart des Adapters; Lücken füllt die Statistik aus Kilometer- und Akkustand.
      const bg = document.visibilityState !== 'visible';
      if (this.needInit) {
        this.needInit = false; this.reiniting = true; this.ecu = null;
        await this.send('ATWS', 3000); const ok = await this.init(); this.reiniting = false;
        this.log('init', ok ? 'Adapter antwortet wieder' : 'keine Antwort nach Neustart des Adapters' + (this.writeErr ? ' – ' + this.writeErr : ''));
        if (!this.connected || gen !== this.gen) return;
      }
      const fresh = {};
      for (const [ecu, did, key, f, prio] of PIDS) {
        if (this.round % prio !== 0) continue;
        const v = await this.read(ecu, did, gen);
        if (v) { try { const x = f(v); if (Number.isFinite(x)) fresh[key] = x; } catch {} }
        if (!this.connected || gen !== this.gen) return;
      }
      this.round++;
      const now = performance.now(), dt = Math.min(now - lastT, 10000) / 3600000; lastT = now;   // nach Lücken nicht hochrechnen
      Object.assign(this.data, fresh);
      if (fresh.hvV != null && fresh.hvA != null) {
        this.data.powerKW = this.data.hvV * this.data.hvA / 1000;   // + = Entladen, − = Laden
        this.data.kWhOut = (this.data.kWhOut || 0) + Math.max(0, this.data.powerKW) * dt;
        this.data.kWhIn = (this.data.kWhIn || 0) + Math.max(0, -this.data.powerKW) * dt;
      }
      // drei Runden ohne Antwort (Auto nach dem Laden neu gestartet, Adapter hängt): Adapter neu initialisieren
      if (!Object.keys(fresh).length && bg) { empty = 0; await new Promise(r => setTimeout(r, 2000)); }
      else if (!Object.keys(fresh).length) {
        if (++empty >= 3) { empty = 0; this.ecu = null; this.status(T('Keine Werte – Adapter wird neu gestartet …', 'No values – restarting adapter …') + ' [' + (this.lastResp || '') + ']', 'warn'); console.warn('OBD leer:', this.lastResp); await this.send('ATWS', 3000); await this.init(); }
      } else empty = 0;
      if (Object.keys(fresh).length) {
        this.lastUpdate = Date.now(); this.restarts = 0;
        if (!this.gotData) { this.gotData = true; this.status(T('Verbunden mit ', 'Connected to ') + (this.device?.name || 'Adapter'), 'ok'); }
        this.emit('data', { ...this.data });
      }
      await new Promise(r => setTimeout(r, 500));   // kurze Pause: Live-Werte hinken sonst mehrere Sekunden nach
    }
  }
}

export const obd = new OBD();
