// Netz-Absicherung für alle Anfragen der App.
// Im Auto bricht das Mobilnetz oft kurz weg. Ohne Zeitgrenze hängt eine Anfrage dann minutenlang –
// die Routenberechnung „startet nicht“ und eine Neuberechnung unterwegs blockiert jede weitere.
// Darum: jede Anfrage ohne eigenes Abbruchsignal bekommt eine Zeitgrenze, Fehler werden verständlich,
// und der Netzstatus ist für die Anzeige abrufbar.
export const net = new EventTarget();
net.online = navigator.onLine !== false;
net.lastFail = 0; net.lastOk = Date.now();

const setOnline = on => {
  if (net.online === on) return;
  net.online = on; net.dispatchEvent(new Event('change'));
};
addEventListener('online', () => setOnline(true));
addEventListener('offline', () => setOnline(false));

const DEFAULT_MS = 25000;
const orig = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  const local = !/^https?:/i.test(url) || url.startsWith(location.origin);
  if (local || init.signal) return orig(input, init);           // eigene Dateien / eigenes Abbruchsignal: unverändert
  const ms = init.timeoutMs || DEFAULT_MS;
  return orig(input, { ...init, signal: AbortSignal.timeout(ms) }).then(r => {
    net.lastOk = Date.now(); setOnline(true); return r;
  }, e => {
    // einzelner Fehler kann auch ein gestörter Dienst sein – „offline“ erst bei 2 Fehlern ohne Erfolg dazwischen
    net.fails = net.lastOk > net.lastFail ? 1 : (net.fails || 0) + 1; net.lastFail = Date.now();
    if (net.fails >= 2 || navigator.onLine === false) setOnline(false);
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error('Keine Antwort vom Server (Internet weg?)');
    if (e instanceof TypeError) throw new Error(navigator.onLine === false ? 'Keine Internetverbindung' : 'Server nicht erreichbar (Internet?)');
    throw e;
  });
};
