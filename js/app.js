import './net.js';   // zuerst: Zeitgrenze und Netzstatus für alle Anfragen
import './controls.js';   // eigene Auswahllisten und Kalender
import { S, save, allProviders, addProvider, priceFor, stationKey, isAC, personalFactor, DEFAULTS, CURRENCIES, money, refreshFx, toDisplay } from './store.js';
import * as TT from './tomtom.js';
import { planFull, socProfile } from './planner.js';
import { obd } from './obd.js';
import { Nav } from './nav.js';
import { Stats } from './stats.js';
import { applyUiTheme, setThemePos, isDay, onTheme } from './theme.js';
import { tollNotes, setVignette, tollsUpdated, tollsStale, tollsReady, TOLLS, vignette, nameOf, DURATIONS, untilFrom, expiring, daysLeft, isDate } from './tolls.js';
import { officialStatus } from './official.js';
import { makeLink, checkImport } from './transfer.js';
import { hasLive, liveAvail } from './ampwhere.js';
import { startBackup, syncNow, restore as backupRestore, restoreIfFresh, backupState } from './backup.js';
import { serverHealth, serverFetch, whoAmI, serverUrl } from './server.js';
import { VOICES, speakNatural, voiceState, bestVoice } from './voice.js';
import { applyLang } from './i18n.js';

export const VERSION = '0.19.4';
const NEWS = [
  ['0.19.4', ['OBD: Die App trennt die Bluetooth-Verbindung nie mehr selbst – laut Protokoll war genau das der Auslöser (nach eigenem Trennen + Neuverbinden scheiterten alle Befehle bis zum Soft-Reset). Stattdessen wird der Adapter auf der bestehenden Verbindung neu gestartet', 'Im Hintergrund (CarPlay, Radio, anderes Navi, Telefonat) fragt die App weiter ab und zeichnet die Fahrt auf – ohne Navigation in der App; bleibt es dort still, wird nichts neu gestartet, und die Lücke wird aus Kilometer- und Akkustand ergänzt', 'Hängt die Verbindung trotzdem, öffnet „OBD verbinden“ direkt die Geräteliste (das half laut Protokoll)', 'Statistik: Die laufende Fahrt steht sofort oben in der Liste; nach einem Halt mit Verbindungspause wird sie gleich gespeichert statt erst nach 10 min Stillstand beim Weiterfahren']],
  ['0.19.2', ['OBD: nach dem Verbinden kurze Pause und je Bluetooth-Dienst bis zu drei Versuche (das Protokoll zeigte „GATT operation failed“ direkt nach dem Verbinden); Schreibfehler werden protokolliert; App-Version steht im Protokoll']],
  ['0.19.1', ['OBD nach einem Stopp: Benachrichtigungen des Adapters werden bei jedem Verbinden ab- und neu angemeldet (der Bluetooth-Stack des Auto-Browsers verlor sie nach dem Schlafen, der Adapter „antwortete nicht“)']],
  ['0.19.0', ['OBD-Verbindungsprotokoll: jeder Verbindungsschritt, Fehler und jedes Hintergrund-/Vordergrund-Ereignis wird mitgeschrieben (Einstellungen → Fahrzeug & OBD) und zur Fehlersuche an den Mac übertragen', 'Automatisch verbinden gibt nicht mehr nach 2 Minuten auf, sondern versucht es weiter, solange die App sichtbar ist; nach Radio/CarPlay sofort neuer Versuch', 'Verbindungsaufbau mit Zeitlimit; schläft der Adapter, wartet die App auf sein Funksignal (wo der Browser das kann); bei jedem Neuversuch frisches Geräte-Objekt']],
  ['0.18.6', ['Ansagen: nie mehr zwei Stimmen übereinander – eine neue Ansage beendet die laufende, auch wenn die natürliche Stimme noch lädt', 'Browser-Stimme: beste verfügbare Stimme (z. B. Anna, Daniel, Google), nie die Spaß-Stimmen von macOS']],
  ['0.18.5', ['OBD nach dem Abschließen/Aussteigen: Die App baut die Bluetooth-Verbindung jetzt jedes Mal frisch auf und versucht es alle 10 s weiter. Sobald das Auto wach ist (Tür öffnen, Bremse), verbindet sie von selbst']],
  ['0.18.4', ['Ladevorgänge werden sofort gespeichert; Ort und Preis werden danach ergänzt (vorher konnte eine Ladung verloren gehen, wenn das Netz hing oder die App zuging)', 'Fahrt ohne Verbindung, bei der der Akku gestiegen ist: Ladung wird geschätzt eingetragen (Verbrauch der Fahrt „geschätzt“); eine von Hand eingetragene Ladung ersetzt die Schätzung', 'Alter Geräte-Abgleich (sync.js) vollständig entfernt, ungenutzter Code aufgeräumt', 'Restliche Meldungen übersetzt; Hinweistext zur Aufzeichnung korrigiert (Ende nach 10 min Stillstand)']],
  ['0.18.3', ['Ladebuch: Schnelllader/AC auch ohne kW-Angabe richtig zugeordnet (aus Menge und Dauer); Hand-Einträge wie Supernova landeten sonst bei AC']],
  ['0.18.2', ['Abgleich auf neuen Speicherplatz umgezogen: ältere App-Fassungen (offene alte Tabs, nicht neu geladenes Auto) können den neuen Stand nicht mehr überschreiben', 'Hinweis, wenn ein älterer Tab des Routenplaners noch offen ist']],
  ['0.18.1', ['Ergänzte Fahrten: auch Ladungen, die schon vor der Lücke begonnen haben, zählen beim Verbrauch mit']],
  ['0.18.0', ['Fahrtenbuch und Ladebuch neu aufgebaut: jeder Eintrag hat eine feste Kennung und Änderungszeit. Beim Abgleich gewinnt je Eintrag die neuere bzw. korrigierte Fassung, Gelöschtes kommt nicht mehr vom anderen Gerät zurück', 'Doppelte Ladevorgänge (live erkannt, nachträglich erkannt, von Hand) werden zu einem zusammengeführt: Menge, Kosten und Name von der Hand-Angabe, Akkustand und Zeiten aus der Messung', 'Von Hand eingetragene kWh gelten als „laut Säule“; der Preis je kWh wird auf die Säulen-kWh gerechnet', 'Fahrten lassen sich bearbeiten und löschen; Löschen und Rückfragen ohne Systemdialoge (die der Auto-Browser unterdrückt)', 'Persönlicher Faktor: Modellverbrauch wird über das echte Tempo aufsummiert; Kurzfahrten unter 10 km zählen nicht, wenig Strecke wird zum Modell hin gemittelt', 'Ladebuch: Anbieter aus der gespeicherten Kennung statt aus dem Namen geraten']],
  ['0.17.6', ['OBD: Antwortet der Adapter nicht, nennt die App jetzt die Lösung – Soft-Reset des Infotainments (Bluetooth des Auto-Browsers hing)']],
  ['0.17.5', ['OBD: Nur noch ein Tab fragt den Adapter ab – ein zweiter offener Tab hat die Antworten abgefangen', 'OBD-Einstellungen werden nicht mehr zwischen den Geräten abgeglichen; „automatisch verbinden“ ist im Auto wieder an']],
  ['0.17.4', ['OBD: Sende- und Empfangskanal immer aus demselben Bluetooth-Dienst (vLink-Dienst zuerst); antwortet der Adapter nicht, wird der andere Dienst versucht. Bleibt der Adapter stumm, wird Bluetooth ganz neu verbunden']],
  ['0.17.3', ['OBD: Beim Neuverbinden konnten zwei Abfrage-Schleifen gleichzeitig laufen – Befehle und Antworten vermischten sich, es kamen keine Werte („verbunden, aber keine Daten“). Behoben; letzte Adapter-Antwort steht unter Einstellungen → Fahrzeug']],
  ['0.17.2', ['Fahrten gehen nicht mehr verloren: Was gefahren wurde, während die App zu oder das OBD getrennt war, wird beim nächsten Verbinden aus dem Kilometerstand ergänzt. Verbrauch = Akku-Differenz plus alles, was dazwischen geladen wurde – auch später von Hand eingetragene Ladungen zählen', 'Eine angefangene Fahrt wird nach längerer Pause nicht mehr verworfen, sondern abgeschlossen', 'Nach dem Neuverbinden liest der Adapter sofort alle Werte frisch']],
  ['0.17.1', ['Geräte-Abgleich neu: Mac und Auto sind ein Klon – Einstellungen, Adressbuch, Vignetten, Fahrten und Ladebuch gleichen sich alle 2 Minuten still ab, ohne Meldungen. Je Einstellung gilt die neueste Änderung', 'Voreinstellung: Lader ab 200 kW, bevorzugt 400 kW, max. 2 km neben der Strecke, schnellste Route ohne Einschränkungen', 'Fahrplan: „Nehmen“ bei Ausweichladern ersetzt jetzt den Stopp zuverlässig (auch wenn der neue Lader davor liegt), „Meiden“ sperrt den ganzen Standort, mehr Ausweichlader', 'Unterwegs: Tipp auf „Nächster Ladestopp“ zeigt alle Lader ± 20 km um den Stopp zum Tauschen', 'Weniger/mehr Verbrauch: wird still geprüft, Meldung nur bei echter Änderung und nicht wiederholt; „Übernehmen“ funktioniert', 'OBD: alter Ladestand (z. B. von vor dem Laden) wird nie mehr zum Planen genommen; nach dem Laden neu verbinden ohne Dauerschleife, Adapter wird bei fehlenden Werten neu gestartet; „OBD verbinden“ nimmt zuerst den bekannten Adapter ohne Geräteliste', 'Restliche deutsche Texte in der englischen Oberfläche übersetzt']],
  ['0.17.0', ['Live-Daten in „Unterwegs“ neu gestaltet: gleich breite, bündige Kacheln mit einheitlicher Schrift – Tempo, Akku (Ladestand, Leistung, Akku- und Kühlmitteltemperatur, OBD-Status), nächster Ladestopp, Uhrzeit/GPS', 'Eigene, große Auswahllisten und ein eigener Kalender im App-Design (Tag/Nacht) statt der winzigen Browser-Fenster – überall in der App, beim Abfahrtsfeld mit Uhrzeit', 'OBD im Stand: „keine Werte – Auto aus?“ statt hochzählender Sekunden']],
  ['0.16.5', ['Zieleingabe schnell: Vorschläge erscheinen schrittweise – eigene Orte sofort, TomTom sobald da; die kostenlose OpenStreetMap-Suche (Photon) bremst nicht mehr (höchstens 3,5 s, bei Ausfall 5 min Pause)', 'Adresse beim Tippen auf die Karte bzw. „Hier“ ebenso abgesichert']],
  ['0.16.4', ['Ladebuch: ein Ladevorgang endet erst nach 90 s ohne Laden (oder beim Losfahren) – ein kurzer Aussetzer teilt ihn nicht mehr; zerstückelte Ladungen am selben Ort werden zusammengeführt', 'Ladebuch zeigt kWh im Akku und ungefähr an der Säule (mit Ladeverlusten)', 'Englische Oberfläche vervollständigt: Adressbuch, Mein Verbrauch, Fahrplan, Routenkarten, Navigation, Laden & Tarife, Konto, Problem melden, Hinweise des Planers', 'Abbiegekarte in der App-Sprache (nicht mehr in der Ansage-Sprache)']],
  ['0.16.3', ['Route wieder sichtbar in „Unterwegs“ (ging beim Wechsel auf die Tageskarte verloren) – gefahrenes Stück grau, offene Strecke blau', 'Kein Hängen mehr bei schlechtem Netz: Zeitgrenze für alle Anfragen, Hinweis „Kein Internet“; Navigation läuft nach Neustart mit der gespeicherten Route sofort weiter, auch offline', 'Fahrten und Ladevorgänge überstehen Neustarts und Verbindungsabbrüche; Verbrauch dann aus dem Akkustand – keine Bruchstücke wie 1,5 kWh mehr', 'OBD-Status in der Navigation (live / Werte alt / getrennt) und automatisches Neuverbinden; Live-Werte schneller', 'Vorwärm-Hinweis früher (abhängig von Akku- und Außentemperatur), Kühlmitteltemperatur als Kontrolle', 'Dicht folgende Abbiegungen: „… dann links“ in der Ansage und deutlich in der Anzeige']],
  ['0.16.2', ['Sicherung gleicht jetzt zwischen deinen Geräten ab: beim Öffnen übernimmt jedes Gerät mit deinem Code den neuesten Stand (z. B. Orte und Vignetten vom Mac ins Auto)', 'Fahrten, Verbrauchsstatistik, Ladebuch und eigene Stationspreise beider Geräte werden zusammengeführt – nichts geht verloren', 'Ein älteres Gerät überschreibt nie mehr einen neueren Stand; haben beide geändert, fragt die App']],
  ['0.16.1', ['Routen berechnen startet sofort: kein Warten mehr bis zu 10 s auf ein genaues GPS – für den Start genügt die letzte bzw. ungefähre Position, der Standort wird im Hintergrund aktuell gehalten', 'Hoher Akku am Ziel (z. B. 80 %): der letzte Ladestopp lädt so weit wie nötig, auch über „laden bis“ – keine „nicht durchplanbaren“ Routen mehr, weil 2 % fehlen; knapp verfehlt gibt es einen Hinweis statt Abbruch']],
  ['0.16', ['Automatische Sicherung aller Daten (Einstellungen, Adressbuch, Vignetten, Ladebuch, Fahrten) verschlüsselt auf deinem Server, gebunden an deinen Zugangscode – nach gelöschtem Browser-Speicher holt der persönliche Link oder der Code alles zurück (Einstellungen → Konto & Geräte)', 'Navigation startet deutlich schneller: Lader und Blitzer werden über ein Raster der Route zugeordnet statt über alle Routenpunkte, die Karte wird nur einmal gezeichnet', 'Kartenbibliothek wird schon beim App-Start im Hintergrund geladen und bleibt über Updates gespeichert']],
  ['0.15.6', ['Vignetten: Datum lässt sich jetzt auch von Hand eintippen – das Jahr springt nicht mehr auf einen falschen Wert, unfertige Eingaben werden nicht gespeichert', 'Gewählte Laufzeit wird gemerkt: Kaufdatum ändern rechnet das Ablaufdatum neu', 'Kauf-Links geprüft: Rumänien jetzt etoll.ro (neue offizielle CNAIR-Plattform), Schweiz e-vignette.ch, Tschechien edalnice.gov.cz, Moldau evinieta.gov.md neu']],
  ['0.15.4', ['Meine Vignetten (Einstellungen → Fahrzeug & OBD): je Land Kaufdatum, Laufzeit und Ablauf – Laufzeit wählen rechnet das Ablaufdatum aus; Erinnerung 14 Tage vor Ablauf; gilt automatisch im Fahrplan', 'Vignetten werden jetzt auch zwischen deinen Geräten abgeglichen']],
  ['0.15.3', ['Adresssuche findet wieder Firmen und Geschäfte (z. B. Euvetpet, Holde Agri, Vis Viridis, Agrifarm): neue TomTom-Ortssuche mit eigenem, größerem Kontingent', 'Eigene Orte (★ Favoriten, 🕘 zuletzt) stehen in der Suche ganz oben; Entfernung zu jedem Vorschlag']],
  ['0.15', ['Maut und Vignetten: im Fahrplan je Land der Route, mit Kauf-Link und „gültig bis“ (Tschechien: E-Auto-Befreiung anmelden); Erinnerung beim Navigationsstart. Regeln werden monatlich geprüft', 'Ladebuch unter „Mein Verbrauch“: erkennt Laden automatisch – auch nachträglich, wenn die App zu war (z. B. zu Hause über Nacht); Zuhause zum Hausstrompreis; Summen nach Schnelllader/AC/Zuhause und Anbieter; bearbeiten, von Hand eintragen, CSV-Export', 'Am Ladestopp: Restaurant, Imbiss, Café, Einkaufen, WC und Tankstelle in Gehweite (OpenStreetMap)', 'Problem melden: unter Einstellungen – kommt mit technischen Angaben beim Admin an']],
  ['0.14.5', ['„Wohin?“ zeigt nur noch die Favoriten und die letzten 3 Ziele', 'Letztes Ziel entfernen: im „Wohin?“-Fenster lange drücken (knapp 1 s), dann „✕ Entfernen“ antippen', 'Meine Orte: „Alle löschen“ für die zuletzt angefahrenen Ziele (einzeln weiter über ✕)']],
  ['0.14', ['Parken am Ziel: öffentliche Parkplätze, Parkhäuser und Tiefgaragen aus OpenStreetMap (Nominatim, Ersatz Overpass) – sortiert nach Fußweg, mit Gebühr, Plätzen, Öffnungszeiten und Höhe', 'Filter: Parkhaus/Tiefgarage, kostenlos, mit Ladesäule (Belegung live aus Ampwhere)', '„Hinfahren“ macht den Parkplatz zum Ziel; unter Planen „P Parken“, in der Navigation der P-Knopf', 'In der Navigation erscheinen 3 km vor dem Ziel automatisch P-Symbole auf der Karte']],
  ['0.13.9', ['Ladeplanung: Wer mit wenig Akku losfährt, bekommt einen starken Lader gleich am Anfang (z. B. 300 kW in der Stadt) statt eines schwachen 50-kW-Laders weiter hinten']],
  ['0.13.8', ['Schmale Fenster (XPENG 1/3 und 2/3, Handy): Menü als eigene Zeile, keine abgeschnittenen Tabs, Einstellungen passen in die Breite', 'Ziel-Ansagen: „In 300 Metern erreichen Sie Ihr Ziel“, Ankunft nur noch einmal angesagt', 'Texte auf dem Navi-Bildschirm in der App-Sprache (Ansagen weiter in der Ansage-Sprache)', 'Schnellere Route: Countdown nur, wenn automatisches Übernehmen an ist']],
  ['0.13.7', ['Schnelllader „Hier“ während der Navigation: sortiert nach Fahrweg plus Umweg entlang der Route – Lader vor dir an der Strecke oben, Lader hinter dir unten mit Hinweis und Umweg', 'Ohne Navigation, aber in Fahrt: Kennzeichnung „in Fahrtrichtung“ / „hinter dir“', 'Ankunftsakku am Lader mit dem echten Fahrweg gerechnet']],
  ['0.13.6', ['Schnelllader in der Nähe / am Ziel: zuerst Ampwhere (mit Live-Belegung), Open Charge Map und offizielle Daten – TomTom nur noch, wo diese nicht reichen']],
  ['0.13.4', ['Planen aufgeräumt: Start/Ziel und Abfahrt/Akku nebeneinander, Route- und Ladeoptionen eingeklappt mit Kurzfassung', '„Meine Orte“ statt Adressbuch-Knopf plus Zuletzt-Liste (beides im selben Fenster)', 'Kein doppelter OBD-Knopf mehr: „OBD verbinden“ oben ist blau hervorgehoben, solange nicht verbunden']],
  ['0.13.2', ['EUR/RON: BNR-Tageskurs (über bnr.ro bzw. cursbnr.ro) mit 4 Nachkommastellen, täglich automatisch (Laden & Tarife, „Jetzt holen“)', 'OBD: bekannter Adapter wird nach dem Start 2 Minuten lang alle 15 s still gesucht', 'OBD nicht verbunden: großer Knopf „OBD verbinden“ unter Planen, in der Navigation die Akku-Anzeige antippen', 'Diensttest zeigt, ob der Browser stilles Wiederverbinden kann']],
  ['0.13', ['Neues Design „reduziert“: Schrift Inter, ruhige Flächen ohne Rahmen, blaue Akzentfarbe', 'Tag- und Nachtansicht für die ganze App und die Karten: automatisch nach Sonnenstand, unter Einstellungen → Dienste & App auch fest auf Tag oder Nacht', 'Einstellungen als Übersicht mit sechs Kacheln (Fahrzeug, Laden, Navigation, Adressbuch, Konto, Dienste) – jede Kachel zeigt den aktuellen Stand, Probleme stehen oben']],
  ['0.12.6', ['Spart TomTom-Kontingent: Adresssuche über OpenStreetMap (Photon); findet sie nichts, kannst du gezielt „mit TomTom suchen“ antippen', 'Ladersuche außerhalb der Ampwhere-Länder zuerst über Open Charge Map, TomTom nur noch für Lücken über 40 km (eine Abfrage je Lücke)']],
  ['0.12.5', ['Adresssuche funktioniert auch, wenn das TomTom-Suchkontingent aufgebraucht ist (dann über OpenStreetMap/Photon)']],
  ['0.12.4', ['Schneller bei langen Strecken: Hauptroute wird sofort berechnet und angezeigt, Alternativrouten kommen im Hintergrund dazu (Cârcea–London: Ergebnis nach ca. 4 s statt 13 s)']],
  ['0.12.3', ['Fehler behoben: Ladeplanung brach mit „reading 0“ ab (Ladekurve des Fahrzeugs wurde bei der Datenprüfung beschädigt und wird jetzt wiederhergestellt)']],
  ['0.12.2', ['Sicherheit: strengere Inhaltsregeln für die Seite (fremder Code kann nicht mehr ausgeführt werden), Daten aus Übertragungs-Links und Abgleich werden geprüft', 'Server: Fehlversuche bei Zugangscodes werden gebremst, Ampwhere wird höchstens alle 45 s abgefragt, Abgleich-Schreibvorgänge begrenzt']],
  ['0.12', ['Reichweite auf der Route: gelbe Marke, wo der Akku unter die Reserve fällt, rote bei 0 % (Prognose mit deinem Live-Verbrauch und den geplanten Stopps)', 'Schnelllader der nächsten 80 km auf der Navi-Karte, mit freien Punkten und Ampelfarbe', 'Schnellere Route unterwegs (ab 3 min) wird angeboten: Übernehmen, Anzeigen, Ablehnen – nach 15 s automatisch übernommen (abschaltbar)', 'Navigation läuft nach Neuladen oder Neustart des Autos innerhalb von 20 min von selbst weiter', 'Karte hell am Tag, dunkel in der Nacht (nach Sonnenstand)', 'Autobahnen und Fähren meiden', 'Kein Ladestand vom Auto nach 90 s: Abfrage mit −5/−1/+1/+5', 'Ansage bei Ankunft am Ziel']],
  ['0.11.1', ['In Rumänien, Bulgarien, Griechenland, Ungarn, Moldau und Serbien sucht die App Lader nur noch über Ampwhere und Open Charge Map – schneller und ohne TomTom-Kontingent', 'Ist das TomTom-Kontingent aufgebraucht, versucht die App 30 Minuten lang keine TomTom-Suche mehr (statt jedes Mal zu warten)']],
  ['0.11', ['Routenberechnung deutlich schneller: alle Routen gleichzeitig, die erste erscheint sofort; kurze Strecken ohne Ladebedarf ohne Ladersuche; Suchabfragen parallel und 10 Minuten zwischengespeichert; Wetter und Ampwhere laufen nebenher']],
  ['0.10.2', ['Neuer Name: EV Routeplaner, mit neuem App-Symbol']],
  ['0.10', ['Persönliche Zugangscodes: Ampwhere-Daten, natürliche Stimme und Abgleich nur noch mit gültigem Code. Tester per Einladungslink, einzeln sperrbar (Einstellungen → Zugang)']],
  ['0.9.4', ['Oberfläche auf Deutsch oder Englisch: Knopf DE/EN oben neben „OBD“ oder unter Einstellungen', '„Navigation starten“ steht jetzt in „Planen“ direkt neben „Routen berechnen“']],
  ['0.9', ['Natürliche Stimme für die Ansagen (Deepgram Aura über deinen eigenen Server) – deutlich flüssiger als die Browser-Stimme. Stimme wählbar unter Einstellungen → Warnungen unterwegs, mit Hörprobe', 'Ansagen werden vorab geladen und kommen ohne Verzögerung; direkt vor dem Abbiegen nur noch die Anweisung selbst („Turn right onto …“)']],
  ['0.8.3', ['Die drehbare Navigationskarte ist jetzt Standard (der Hinweis „Test-Karte“ entfällt). Die flache Karte bleibt als Ausweichlösung in den Einstellungen und springt automatisch ein, wenn ein Browser die drehbare nicht darstellen kann']],
  ['0.8.2', ['Ampwhere: DC-Preise aller Anbieter werden erkannt (OMV, PPC, Renovatio, MOL usw.)']],
  ['0.8.1', ['Anbieter-Tarife werden täglich automatisch mit den aktuellen Ampwhere-Preisen gefüllt (von Hand gesetzte Preise bleiben fest)', 'Fahrtrichtung: Karte dreht jetzt nach dem Straßenverlauf statt nach dem GPS-Kurs – kein Schrägstellen mehr in Kurven, Position liegt auf der Straße', 'Abweichung von der Route wird auf langen Geraden genauer erkannt']],
  ['0.8', ['„Unterwegs“ neu im Stil der XPENG-Navigation: Karte über die ganze Fläche, kompakte helle Abbiegekarte oben links mit Straßenschild, Fortschritt, Restzeit, Ankunft und Akku bei Ankunft', 'Passt sich an Vollbild, 2/3 und 1/3 des Bildschirms und an die Adressleiste an', 'Große Knöpfe unten links: Ende, Ton, Ansage, Neu planen, Ansicht, Lader', 'Ohne laufende Navigation: „Wohin?“ – Ziel aus Adressbuch oder letzten Zielen antippen, Route wird geplant und die Navigation startet sofort']],
  ['0.7.1', ['Ansagen und Abbiegehinweise auf Englisch (umstellbar in Einstellungen → Warnungen unterwegs)', 'Abbiegehinweis neben der Karte statt darüber – die Karte bleibt frei', 'Karte von Hand verschoben oder gezoomt: nach 10 s automatisch wieder mitgeführt, sofort per „◎ Zentrieren“', 'Neuberechnung unterwegs robuster: keine Fehlalarme mehr in Unterführungen, keine Wendeschleifen durch falsche Fahrtrichtung im Stand', 'Zwischenziele per Kartenklick sind jetzt Durchfahrtspunkte ohne „Wegpunkt erreicht“-Ansage']],
  ['0.7', ['Ampwhere (mit Erlaubnis): Live-Belegung und Preise je Ladepunkt für Rumänien, Bulgarien, Griechenland, Ungarn, Moldau und Serbien – auch für iHunt, Eldrive, Renovatio usw.', 'Automatischer Abgleich der Einstellungen zwischen Mac, iPhone und Auto (verschlüsselt über deinen eigenen Server)']],
  ['0.6.2', ['Unterwegs: größere Karte, kompakte Abbiegeanzeige oben links, kleinere Schrift rechts', 'Übertragung: eigener Bestätigungsdialog (funktioniert auch, wenn der Auto-Browser Systemdialoge unterdrückt)']],
  ['0.6.1', ['Einstellungen auf ein anderes Gerät übertragen: Link erstellen (Einstellungen), im Auto öffnen, bestätigen – Schlüssel, Tarife, Guthaben und Adressbuch sind da']],
  ['0.6', ['Griechenland: offizielle Preise aller gemeldeten Ladestationen (EU-Pflichtdaten nach AFIR, inkl. MwSt., Grund- und Zeitpreise), täglich automatisch aktualisiert; fehlende Stationen werden ergänzt', 'Reihenfolge der Preise: eigener Stationspreis → offizieller Preis → Anbieter-Tarif → Open Charge Map']],
  ['0.5', ['Preise je Station (✎ Preis im Fahrplan), Nacht- und AC-Preise je Anbieter, Preise aus Open Charge Map automatisch', 'AC-Laden: Mindestleistung 11 oder 22 kW (auch AC), Ladezeit mit Onboard-Lader 11 kW; „auch AC“ in der Liste unterwegs (Hotel, über Nacht)']],
  ['0.4', ['Neue Navigationskarte (Test): dreht in Fahrtrichtung, geneigt, TomTom-Vektorkarte mit Verkehr; Umschalter Fahrtrichtung / Norden / Gesamt. Einschalten unter Einstellungen oder mit …/?beta=1']],
  ['0.3.1', ['Navigation: gezeichnete Abbiegepfeile (auch Kreisverkehr mit Ausfahrtnummer), Wegweiser mit Straßennummern und Zielorten, Fahrspurempfehlung']],
  ['0.3', ['Vorwärmen: Ansage zum richtigen Zeitpunkt (je nach Akkutemperatur), Kontrolle über OBD, ob der Akku warm wird; Ladezeiten mit warmem Akku', 'Tempolimit-Anzeige und Ansage bei Überschreitung (Limits von TomTom)', 'Blitzer-Ansagen (feste Blitzer aus OpenStreetMap), standardmäßig aus und nur in erlaubten Ländern (voreingestellt RO, BG)']],
  ['0.2.3', ['Weiche Reserve: ein deutlich besserer oder günstigerer Lader kurz hinter der Reserve-Grenze kann gewählt werden (mit Hinweis)']],
  ['0.2.2', ['Zwischenstopps laden nur bis 80 %, wenn ohnehin noch ein Stopp folgt (schneller)']],
  ['0.2.1', ['Planer: Lücken in der Ladersuche werden per Umkreissuche geschlossen; notfalls Laden gleich am Start oder mit knapperer Reserve an einem starken Lader; „nicht erreichbar“ statt negativer Prozente']],
  ['0.2', ['Open Charge Map als zweite Quelle für Ladestationen (mehr Auswahl, doppelte werden zusammengeführt)', 'Guthaben je Anbieter: Anbieter mit Guthaben werden bevorzugt (z. B. iHunt)']],
  ['0.1.9', ['Updates kommen sofort an: die App fragt beim Laden immer nach der neuesten Version']],
  ['0.1.8', ['Ladesuche repariert: TomTom-Streckensuche lieferte mit Kategoriefilter keine Treffer – jetzt ohne Filter, mit Mindestleistung, in zwei Durchgängen']],
  ['0.1.7', ['Ladesuche: alle Suchwörter zusammengeführt, Leistung erst in der App gefiltert, Pausen gegen TomTom-Limits; Statuszeile zeigt Trefferzahlen; „Ladesuche testen“ unter Einstellungen']],
  ['0.1.6', ['Ladesuche robuster: mehrere Suchvarianten bei TomTom, sonst Umkreissuche entlang der Strecke; Fehler von TomTom werden angezeigt']],
  ['0.1.5', ['Neuer Ladeanbieter OMV / Petrom', 'Eigene Ladeanbieter anlegen, und Suchbegriffe je Anbieter, um Stationen zuzuordnen (z. B. „supernova“ → Eldrive)']],
  ['0.1.4', ['Neuer Ladeanbieter: Eldrive (z. B. Supernova Pitești)']],
  ['0.1.3', ['Adressbuch: Zuhause und Arbeit als Schnellknöpfe, Favoriten als Start, Zwischenziel oder Ziel, umbenennen, sortieren, löschen; letzte Ziele verwalten']],
  ['0.1.2', ['Währungen: Tarife je Anbieter in EUR oder RON, Anzeigewährung wählbar, Wechselkurs automatisch (EZB)']],
  ['0.1.1', ['Ohne TomTom-Schlüssel: Ladestationen aus OpenStreetMap entlang der ganzen Strecke statt nur der ersten 400 im Umkreis']],
  ['0.1', ['Erste Version für den XPENG G6: Planen mit Ladestopps, TomTom-Verkehr und -Belegung, OBD direkt im Auto-Browser (iCar Pro 2S), Navigation mit Neuplanung, Verbrauchsstatistik mit persönlichem Faktor']],
];

import { $, $$, esc, fmtTime, fmtDur, fmtNum, eur, toast, gmaps, ask } from './util.js';
export { $, $$, esc, fmtTime, fmtDur, fmtNum, eur, toast, gmaps };

// ---------------- Zustand ----------------
export const app = {
  start: null, dest: null, vias: [], routes: [], plans: [], sel: 0, fixed: [], avoid: new Set(),
  gps: null, startSoc: null, tempC: null, lastOpt: null,
};
const LAST = 'g6rp.obdLast';
export function lastCar() { try { return JSON.parse(localStorage.getItem(LAST) || 'null'); } catch { return null; } }

// ---------------- Tabs ----------------
export function showView(v, sec) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'view-' + v));
  if (v === 'plan') setTimeout(() => map.invalidateSize(), 50);
  if (v === 'nav') nav.show();
  if (v === 'stats') stats.render();
  if (v === 'settings') { renderSettings(); openSettings(sec || null); }
}
$$('.tabs button').forEach(b => b.onclick = () => showView(b.dataset.view));

// ---------------- Einstellungen: Kachel-Übersicht ----------------
const SEC_TITLE = { vehicle: ['Fahrzeug & OBD', 'Vehicle & OBD'], charge: ['Laden & Tarife', 'Charging & tariffs'], nav: ['Navigation & Ansagen', 'Navigation & voice'], account: ['Konto & Geräte', 'Account & devices'], app: ['Dienste & App', 'Services & app'] };
const tl = (de, en) => (S.uiLang === 'en' ? en : de);
export function openSettings(sec) {
  if (sec === 'book') { openBook(); sec = null; }
  const v = $('#view-settings');
  if (sec) { v.dataset.sec = sec; $('#setTitle').textContent = tl(...SEC_TITLE[sec]); if (sec === 'vehicle') renderVignettes(); }
  else { delete v.dataset.sec; renderSetHome(); }
  window.scrollTo(0, 0);
}
function renderSetHome() {
  const on = Object.values(S.providers).filter(p => p.on).length;
  const sum = {
    vehicle: `${S.vehicle.name} · ${S.vehicle.capacity} kWh · OBD ${obd.connected ? tl('verbunden', 'connected') : tl('nicht verbunden', 'not connected')}${Object.keys(S.vignettes || {}).length ? ' · ' + tl('Vignetten', 'Vignettes') + ' ' + Object.keys(S.vignettes).map(i => TOLLS[i]?.cc || i).join(', ') : ''}`,
    charge: `${on} ${tl('Anbieter aktiv', 'providers active')} · ${tl('ab', 'from')} ${S.plan.minKW} kW · ${tl('Preise', 'prices')} ${S.ampAuto ? tl('automatisch', 'automatic') : tl('von Hand', 'manual')}`,
    nav: `${tl('Ansagen', 'Voice')} ${S.navLang === 'de' ? tl('Deutsch', 'German') : tl('Englisch', 'English')} · ${S.voice?.mode === 'cloud' ? (S.voice.speaker || 'thalia').replace(/^./, c => c.toUpperCase()) : tl('Browser-Stimme', 'browser voice')} · ${tl('Tag/Nacht', 'Day/night')} ${({ auto: tl('automatisch', 'automatic'), day: tl('immer Tag', 'always day'), night: tl('immer Nacht', 'always night') })[S.theme || 'auto']}`,
    book: `${S.favorites.length} ${tl('Einträge', 'entries')}${S.favorites.length ? ': ' + S.favorites.slice(0, 4).map(f => f.name).join(', ') : ''}`,
    account: S.access?.code ? `${S.access.name || tl('Zugang', 'Access')}${S.access.admin ? ' (Admin)' : ''} · ${tl('Abgleich', 'Sync')} ${S.sync?.on ? tl('an', 'on') : tl('aus', 'off')}` : tl('Kein Zugangscode eingetragen', 'No access code yet'),
    app: `TomTom ${!TT.hasKey() ? tl('fehlt', 'missing') : 'ok'} · Open Charge Map ${TT.hasOCM() ? 'ok' : tl('fehlt', 'missing')} · v${VERSION}`,
  };
  const exp = expiring();
  const warn = { account: !S.access?.code, app: !TT.hasKey(), vehicle: exp.length > 0 };
  for (const [k, txt] of Object.entries(sum)) { const el = $('#sum-' + k); if (el) { el.textContent = txt; el.classList.toggle('warn', !!warn[k]); } }
  $$('#setHome .setTile b').forEach(b => { const k = b.parentElement.dataset.open; if (SEC_TITLE[k]) b.textContent = tl(...SEC_TITLE[k]); else if (k === 'book') b.textContent = tl('Adressbuch', 'Address book'); });
  const alert = !TT.hasKey() ? tl('Kein TomTom-Schlüssel: Planung ohne Verkehr und ohne Belegung.', 'No TomTom key: planning without traffic or availability.')
    : exp.length ? exp.map(v => v.days < 0 ? tl(`Vignette ${nameOf(v.iso)} ist abgelaufen.`, `${nameOf(v.iso)} vignette has expired.`) : tl(`Vignette ${nameOf(v.iso)} läuft in ${v.days} Tagen ab.`, `${nameOf(v.iso)} vignette expires in ${v.days} days.`)).join(' ') : '';
  $('#setAlert').classList.toggle('hidden', !alert); $('#setAlertText').textContent = alert;
}
$$('#setHome [data-open]').forEach(b => b.onclick = () => openSettings(b.dataset.open));
$('#btnSetBack').onclick = () => openSettings(null);
document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) { e.preventDefault(); showView(g.dataset.goto, g.dataset.sec); } });

// ---------------- Tag/Nacht ----------------
setThemePos(lastCar()?.pos); applyUiTheme();
let themeDay = isDay();
onTheme(day => { if (day === themeDay) return; themeDay = day; refreshTiles(); nav.applyTheme?.(); });
setInterval(() => { setThemePos(nav.gps || app.gps || lastCar()?.pos); applyUiTheme(); }, 5 * 60000);

// ---------------- Karte ----------------
const dark = () => document.documentElement.dataset.theme !== 'light';
export const map = L.map('map', { zoomControl: true }).setView([45.9, 24.9], 6);
let baseLayer = L.tileLayer(TT.tileUrl(dark()), { maxZoom: 19, attribution: TT.hasKey() ? '© TomTom' : '© OpenStreetMap' }).addTo(map);
export function refreshTiles() {
  map.removeLayer(baseLayer);
  baseLayer = L.tileLayer(TT.tileUrl(dark()), { maxZoom: 19, attribution: TT.hasKey() ? '© TomTom' : '© OpenStreetMap' }).addTo(map);
  nav.refreshTiles();
}
const layers = L.layerGroup().addTo(map);
map.on('click', async e => {
  const p = { lat: e.latlng.lat, lon: e.latlng.lng };
  const pop = L.popup().setLatLng(e.latlng).setContent('<div>Adresse wird gesucht …</div>').openOn(map);
  let name = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  try { name = await TT.reverse(p); } catch {}
  p.name = name;
  const div = document.createElement('div');
  div.innerHTML = `<b>${esc(name)}</b><div class="popBtns"><button data-a="dest">Als Ziel</button><button data-a="via">Als Zwischenziel</button><button data-a="start">Als Start</button></div>`;
  div.onclick = ev => {
    const a = ev.target.dataset.a; if (!a) return;
    if (a === 'dest') setDest(p); else if (a === 'start') setStart(p); else addVia(p);
    map.closePopup();
    if (app.routes.length) plan();
  };
  pop.setContent(div);
});
function pinIcon(txt, color) { return L.divIcon({ className: '', html: `<div class="pin" style="background:${color}">${txt}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }); }

// ---------------- Eingaben ----------------
function autocomplete(input, onPick) {
  const list = input.parentElement.querySelector('.acList');
  let timer, items = [], sel = -1;
  const close = () => { list.classList.remove('on'); sel = -1; };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    input._p = null;
    timer = setTimeout(() => run(false), 280);
  });
  // Eigene Orte, TomTom Places und OpenStreetMap gleichzeitig; nur die Antwort der letzten Eingabe zählt
  let seq = 0;
  const run = async withTomTom => {
    const q = input.value.trim(), my = ++seq;
    // Zwischenstände sofort zeigen (eigene Orte, dann TomTom, dann OpenStreetMap)
    const partial = r => { if (my === seq && r.length) draw(r, false, q); };
    let res; try { res = await TT.search(q, app.gps, withTomTom, partial); } catch (e) { res = []; }
    if (my !== seq) return;
    draw(res, true, q, withTomTom);
  };
  const draw = (res, final, q, withTomTom = false) => {
    items = res;
    const offer = final && !withTomTom && !items.length && q.length >= 3 && TT.canSearchTomTom();
    list.innerHTML = items.map((r, i) => `<div data-i="${i}">${r.own === 'fav' ? '★ ' : r.own === 'recent' ? '🕘 ' : ''}${esc(r.name)}${r.km != null ? ` <span class="muted small">${fmtNum(r.km, r.km < 10 ? 1 : 0)} km</span>` : ''}</div>`).join('')
      + (offer ? `<div data-tt="1" class="muted">🔍 ${S.uiLang === 'en' ? 'Nothing found – search with TomTom' : 'Nichts gefunden – mit TomTom suchen'}</div>` : '')
      + (final && withTomTom && !items.length ? `<div class="muted">${S.uiLang === 'en' ? 'Nothing found' : 'Nichts gefunden'}</div>` : '');
    list.classList.toggle('on', items.length > 0 || offer || (final && withTomTom));
  };
  // Enter ohne Treffer: gezielt TomTom fragen
  input.addEventListener('keyup', e => { if (e.key === 'Enter' && !items.length && TT.canSearchTomTom() && input.value.trim().length >= 3) run(true); });
  input.addEventListener('keydown', e => {
    if (!list.classList.contains('on')) return;
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[Math.max(0, sel)]) { pick(items[Math.max(0, sel)]); close(); } return; }
    else return;
    [...list.children].forEach((d, i) => d.classList.toggle('sel', i === sel));
  });
  list.addEventListener('mousedown', e => {
    if (e.target.closest('[data-tt]')) { e.preventDefault(); run(true); return; }
    const d = e.target.closest('[data-i]'); if (d) { pick(items[+d.dataset.i]); close(); }
  });
  // TomTom-Vorschläge haben noch keine Koordinaten: beim Auswählen 1× nachladen
  const pick = async it => {
    if (it.lat == null) { input.value = it.name; try { it = await TT.placeDetails(it); } catch (e) { toast((S.uiLang === 'en' ? 'Could not load the place: ' : 'Ort konnte nicht geladen werden: ') + e.message); return; } }
    onPick(it);
  };
  input.addEventListener('blur', () => setTimeout(close, 200));
}
function setStart(p) { app.start = p; $('#inStart').value = p ? p.name : ''; drawMarkers(); }
function setDest(p) {
  if (p && !p.parking) import('./parking.js').then(P => P.parkingNear(p, 1000)).catch(() => {});   // Parkplätze schon mal im Hintergrund holen
  app.dest = p; $('#inDest').value = p ? p.name : ''; drawMarkers();
  if (p) { S.recent = [p, ...S.recent.filter(r => r.name !== p.name)].slice(0, 12); save(); fillLists(); }
}
export function addVia(p = null) { app.vias.push(p); renderVias(); drawMarkers(); }
function renderVias() {
  const box = $('#vias'); box.innerHTML = '';
  app.vias.forEach((v, i) => {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<label>Zwischenziel ${i + 1}</label><div class="row"><div class="ac grow"><input placeholder="Zwischenziel" value="${esc(v?.name || '')}" autocomplete="off"><div class="acList"></div></div><button class="btn icon" title="nach oben">↑</button><button class="btn icon">✕</button></div>`;
    const [up, del] = wrap.querySelectorAll('.btn');
    autocomplete(wrap.querySelector('input'), p => { app.vias[i] = p; wrap.querySelector('input').value = p.name; drawMarkers(); });
    del.onclick = () => { app.vias.splice(i, 1); renderVias(); drawMarkers(); };
    up.onclick = () => { if (i > 0) { [app.vias[i - 1], app.vias[i]] = [app.vias[i], app.vias[i - 1]]; renderVias(); } };
    box.appendChild(wrap);
  });
}
function fillLists() {
  $('#btnBook').textContent = S.uiLang === 'en' ? 'My places' : 'Meine Orte';   // Adressbuch und zuletzt angefahren im selben Fenster
  const h = S.favorites.find(f => f.kind === 'home'), w = S.favorites.find(f => f.kind === 'work');
  $('#btnHome').title = h ? h.addr || h.name : 'Noch nicht gespeichert';
  $('#btnWork').title = w ? w.addr || w.name : 'Noch nicht gespeichert';
  if (!$('#abook').classList.contains('hidden')) renderBook();
}
// ---------------- Adressbuch ----------------
const KIND = { home: '🏠', work: '💼', fav: '★' };
function bookEntry(p, kind = 'fav', name) {
  return { name: name || p.label || p.name.split(',')[0], addr: p.addr || p.name, lat: p.lat, lon: p.lon, kind };
}
function asPoint(f) { return { name: f.name + (f.addr && f.addr !== f.name ? ', ' + f.addr : ''), lat: f.lat, lon: f.lon, label: f.name }; }
async function saveToBook(p, kind = 'fav') {
  const name = kind === 'home' ? 'Zuhause' : kind === 'work' ? 'Arbeit' : await ask(tl('Name für diese Adresse:', 'Name for this address:'), { input: p.label || p.name.split(',')[0], ok: tl('Speichern', 'Save') });
  if (!name) return false;
  if (kind !== 'fav') S.favorites = S.favorites.filter(f => f.kind !== kind);
  S.favorites.push(bookEntry(p, kind, name)); save(); fillLists(); toast(tl(`„${name}“ gespeichert`, `“${name}” saved`)); return true;
}
async function quick(kind) {
  const f = S.favorites.find(x => x.kind === kind);
  if (f) { setDest(asPoint(f)); return; }
  const label = kind === 'home' ? 'Zuhause' : 'Arbeit';
  if (app.dest && await ask(tl(`${label} ist noch nicht gespeichert. Das aktuelle Ziel „${app.dest.name}“ als ${label} speichern?`, `${kind === 'home' ? 'Home' : 'Work'} is not saved yet. Save the current destination “${app.dest.name}” as ${kind === 'home' ? 'home' : 'work'}?`), { ok: tl('Speichern', 'Save') })) await saveToBook(app.dest, kind);
  else { toast(tl(`${label} im Adressbuch festlegen`, `Set ${kind === 'home' ? 'home' : 'work'} in the address book`)); openBook(); }
}
function openBook() { $('#abook').classList.remove('hidden'); renderBook(); }
function renderBook() {
  const order = { home: 0, work: 1, fav: 2 };
  const list = S.favorites.map((f, i) => ({ f, i })).sort((a, b) => order[a.f.kind || 'fav'] - order[b.f.kind || 'fav']);
  $('#abList').innerHTML = list.map(({ f, i }) => `<div class="abItem"><div class="ic">${KIND[f.kind || 'fav']}</div><div><b>${esc(f.name)}</b><div class="small muted">${esc(f.addr || '')}</div></div>
    <div class="acts"><button class="btn primary" data-ab="dest" data-i="${i}">Ziel</button><button class="btn" data-ab="via" data-i="${i}">Zwischenziel</button><button class="btn" data-ab="start" data-i="${i}">Start</button>
    <button class="btn" data-ab="ren" data-i="${i}" title="Umbenennen">✎</button><button class="btn" data-ab="kind" data-i="${i}" title="Zuhause / Arbeit / Favorit">${KIND[f.kind || 'fav']}↻</button><button class="btn" data-ab="up" data-i="${i}" title="nach oben">↑</button><button class="btn" data-ab="del" data-i="${i}" title="Löschen">✕</button></div></div>`).join('')
    || '<div class="small muted">Noch leer. Oben eine Adresse suchen, unten ein letztes Ziel mit ★ speichern oder beim Ziel auf ☆ tippen.</div>';
  $('#abRecent').innerHTML = S.recent.map((r, i) => `<div class="abItem"><div class="ic">🕘</div><div>${esc(r.name)}</div><div class="acts"><button class="btn primary" data-rc="dest" data-i="${i}">Ziel</button><button class="btn" data-rc="via" data-i="${i}">Zwischenziel</button><button class="btn" data-rc="save" data-i="${i}">★ speichern</button><button class="btn" data-rc="del" data-i="${i}">✕</button></div></div>`).join('') || '<div class="small muted">Noch keine.</div>';
}
$('#abClearRecent').onclick = () => {
  const b = $('#abClearRecent');
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = tl('Wirklich alle löschen?', 'Really delete all?'); b.classList.add('end'); setTimeout(() => { delete b.dataset.sure; b.textContent = tl('Alle löschen', 'Delete all'); b.classList.remove('end'); }, 4000); return; }
  S.recent = []; save(); fillLists(); renderBook(); nav.renderIdle?.(true); toast(tl('Zuletzt angefahrene Ziele gelöscht', 'Recent destinations deleted'));
};
$('#abook').addEventListener('click', async e => {
  if (e.target.id === 'abook' || e.target.id === 'abClose') { $('#abook').classList.add('hidden'); return; }
  const b = e.target.closest('[data-ab],[data-rc]'); if (!b) return;
  const i = +b.dataset.i;
  if (b.dataset.ab) {
    const f = S.favorites[i]; const act = b.dataset.ab;
    if (act === 'dest') { setDest(asPoint(f)); $('#abook').classList.add('hidden'); }
    if (act === 'via') { addVia(asPoint(f)); $('#abook').classList.add('hidden'); }
    if (act === 'start') { setStart(asPoint(f)); $('#abook').classList.add('hidden'); }
    if (act === 'ren') { const n = await ask(tl('Neuer Name:', 'New name:'), { input: f.name, ok: tl('Speichern', 'Save') }); if (n) { f.name = n.slice(0, 60); save(); } }
    if (act === 'kind') {
      const next = { fav: 'home', home: 'work', work: 'fav' }[f.kind || 'fav'];
      if (next !== 'fav') S.favorites.forEach(x => { if (x.kind === next) x.kind = 'fav'; });
      f.kind = next; if (next === 'home') f.name = 'Zuhause'; if (next === 'work') f.name = 'Arbeit'; save();
    }
    if (act === 'up' && i > 0) { [S.favorites[i - 1], S.favorites[i]] = [S.favorites[i], S.favorites[i - 1]]; save(); }
    if (act === 'del' && await ask(tl(`„${f.name}“ löschen?`, `Delete “${f.name}”?`), { ok: tl('Löschen', 'Delete') })) { const k = S.favorites.indexOf(f); if (k >= 0) S.favorites.splice(k, 1); save(); }
  } else {
    const r = S.recent[i]; const act = b.dataset.rc;
    if (act === 'dest') { setDest(r); $('#abook').classList.add('hidden'); }
    if (act === 'via') { addVia(r); $('#abook').classList.add('hidden'); }
    if (act === 'save') await saveToBook(r);
    if (act === 'del') { S.recent.splice(i, 1); save(); }
  }
  fillLists(); renderBook();
});
autocomplete($('#inStart'), setStart);
autocomplete($('#inDest'), setDest);
autocomplete($('#abSearch'), p => { $('#abSearch').value = ''; saveToBook(p); });
$$('[data-clear]').forEach(b => b.onclick = () => { if (b.dataset.clear === 'inStart') setStart(null); else setDest(null); });
$('#btnVia').onclick = () => addVia();
$('#btnSwap').onclick = () => { const s = app.start, d = app.dest; setStart(d); app.dest = s; $('#inDest').value = s?.name || ''; drawMarkers(); };
$('#btnBook').onclick = openBook;

// ---------------- Meine Vignetten ----------------
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function vigState(iso) {
  const v = vignette(iso); if (!v) return '';
  const loc = S.uiLang === 'en' ? 'en-GB' : 'de-DE', days = daysLeft(v.until), notYet = v.from && v.from > todayISO();
  return v.perm ? `<span class="ok">✓ ${tl('angemeldet', 'registered')}</span>` : days < 0 ? `<span class="bad">${tl('abgelaufen', 'expired')}</span>`
    : notYet ? `<span class="warn">${tl('gültig ab', 'valid from')} ${new Date(v.from + 'T12:00').toLocaleDateString(loc)}</span>`
    : days <= 14 ? `<span class="warn">${days === 0 ? tl('läuft heute ab', 'expires today') : tl(`läuft in ${days} Tag${days === 1 ? '' : 'en'} ab`, `expires in ${days} day${days === 1 ? '' : 's'}`)}</span>`
    : `<span class="ok">✓ ${tl('gültig', 'valid')} · ${tl(`noch ${days} Tage`, `${days} days left`)}</span>`;
}
// Nur Status und die anderen Felder der Zeile auffrischen – das Feld, in dem gerade getippt wird, bleibt unangetastet
function refreshVigRow(iso) {
  const row = $(`#vigList [data-row="${iso}"]`), v = vignette(iso); if (!row || !v) return;
  row.querySelector('.vigState').innerHTML = vigState(iso);
  for (const [sel, val] of [['[data-vf]', v.from || ''], ['[data-vu]', v.until || ''], ['[data-vd]', v.dur || '']]) {
    const el = row.querySelector(sel); if (el && el !== document.activeElement && el.value !== val) el.value = val;
  }
}
const DMIN = '2020-01-01', DMAX = '2099-12-31';
export function renderVignettes() {
  const en = S.uiLang === 'en';
  const isos = Object.keys(S.vignettes || {}).filter(iso => TOLLS[iso]).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  $('#vigList').innerHTML = isos.map(iso => {
    const v = vignette(iso), T = TOLLS[iso];
    return `<div class="item vig" data-row="${iso}"><span class="ccb">${T.cc}</span><div><div><b>${esc(nameOf(iso))}</b> · <span class="vigState">${vigState(iso)}</span></div>
      ${T.kind === 'exempt' ? `<div class="small muted">${tl('Befreiung für Elektroautos – bei eDálnice angemeldet.', 'EV exemption – registered with eDálnice.')}</div>` : `<div class="vigRow">
        <label>${tl('gekauft / gültig ab', 'bought / valid from')}<input type="date" data-vf="${iso}" min="${DMIN}" max="${DMAX}" value="${v.from || ''}"></label>
        <label>${tl('Laufzeit', 'Duration')}<select data-vd="${iso}"><option value="">${tl('– von Hand –', '– manual –')}</option>${DURATIONS.map(([k, n]) => `<option value="${k}"${v.dur === k ? ' selected' : ''}>${n[en ? 1 : 0]}</option>`).join('')}</select></label>
        <label>${tl('gültig bis', 'valid until')}<input type="date" data-vu="${iso}" min="${DMIN}" max="${DMAX}" value="${v.until || ''}"></label></div>`}</div>
      <div class="row" style="gap:6px;flex-wrap:nowrap">${T.url ? `<a class="btn" style="margin:0" target="_blank" rel="noopener" href="${T.url}" title="${tl('Offizielle Seite', 'Official site')}">↗</a>` : ''}<button class="btn" style="margin:0" data-vx="${iso}" aria-label="${tl('Entfernen', 'Remove')}">✕</button></div></div>`;
  }).join('') || `<div class="small muted">${tl('Noch keine Vignetten eingetragen.', 'No vignettes yet.')}</div>`;
  const avail = Object.entries(TOLLS).filter(([iso, T]) => (T.kind === 'vignette' || T.kind === 'exempt') && !isos.includes(iso)).sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0])));
  $('#vigAdd').innerHTML = avail.map(([iso, T]) => `<option value="${iso}">${T.cc} – ${esc(nameOf(iso))}${T.kind === 'exempt' ? tl(' (E-Auto befreit, Anmeldung)', ' (EV exempt, registration)') : ''}</option>`).join('');
  $('#btnVigAdd').disabled = !avail.length;
}
// Eingaben (einmal gebunden). „change“ kommt beim Tippen schon bei halben Jahreszahlen → nur plausible Daten speichern,
// nichts neu aufbauen; beim Verlassen des Feldes einen unfertigen Wert auf den gespeicherten zurücksetzen.
$('#vigList').addEventListener('change', e => {
  const el = e.target, iso = el.dataset.vf || el.dataset.vu || el.dataset.vd; if (!iso) return;
  const v = vignette(iso); if (!v) return;
  if (el.dataset.vf) {
    if (!isDate(el.value)) return;
    const until = v.dur ? untilFrom(el.value, v.dur) : v.until;
    setVignette(iso, until && until >= el.value ? until : untilFrom(el.value, '12m'), el.value);
  } else if (el.dataset.vu) {
    if (!isDate(el.value)) return;
    setVignette(iso, el.value, v.from && v.from > el.value ? '' : undefined, null);
  } else {
    if (!el.value) { setVignette(iso, v.until, undefined, null); }
    else { const from = isDate(v.from) ? v.from : todayISO(); setVignette(iso, untilFrom(from, el.value), from, el.value); }
  }
  refreshVigRow(iso);
});
$('#vigList').addEventListener('focusout', e => {
  const el = e.target, iso = el.dataset.vf || el.dataset.vu; if (!iso || el.type !== 'date') return;
  if (el.value && isDate(el.value)) return;
  const v = vignette(iso); el.value = (el.dataset.vf ? v?.from : v?.until) || '';
  if (el.dataset.vu || el.value) toast(tl('Datum unvollständig – bitte TT.MM.JJJJ eingeben', 'Incomplete date – please enter the full date'));
  refreshVigRow(iso);
});
$('#vigList').addEventListener('click', e => {
  const b = e.target.closest('[data-vx]'); if (!b) return;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = tl('Löschen?', 'Delete?'); b.classList.add('end'); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '✕'; b.classList.remove('end'); } }, 3000); return; }
  setVignette(b.dataset.vx, ''); renderVignettes();
});
$('#btnVigAdd').onclick = () => {
  const iso = $('#vigAdd').value; if (!iso) return;
  const today = todayISO();
  if (TOLLS[iso].kind === 'exempt') setVignette(iso, '2099-12-31', today);
  else setVignette(iso, untilFrom(today, '12m'), today, '12m');   // Vorschlag: ab heute 12 Monate – Datum danach anpassen
  renderVignettes();
};
// Erinnerung: einmal am Tag, wenn eine Vignette in ≤ 14 Tagen abläuft
setTimeout(() => {
  const ex = expiring(); if (!ex.length) return;
  const key = 'g6rp.vigRemind', day = todayISO();
  try { if (localStorage.getItem(key) === day) return; localStorage.setItem(key, day); } catch {}
  toast(ex.map(v => v.days < 0 ? tl(`Vignette ${nameOf(v.iso)} ist abgelaufen`, `${nameOf(v.iso)} vignette has expired`) : tl(`Vignette ${nameOf(v.iso)} läuft in ${v.days} Tag${v.days === 1 ? '' : 'en'} ab`, `${nameOf(v.iso)} vignette expires in ${v.days} day${v.days === 1 ? '' : 's'}`)).join(' · '), 8000);
}, 4000);

// ---------------- Problem melden ----------------
const errLog = [];
const logErr = m => { errLog.push(new Date().toTimeString().slice(0, 8) + ' ' + String(m).slice(0, 300)); if (errLog.length > 25) errLog.shift(); };
addEventListener('error', e => logErr(e.message + (e.filename ? ' @' + e.filename.split('/').pop() + ':' + e.lineno : '')));
addEventListener('unhandledrejection', e => logErr('Promise: ' + (e.reason?.message || e.reason)));
{ const ce = console.error.bind(console); console.error = (...a) => { logErr(a.map(x => x?.message || x).join(' ')); ce(...a); }; }
function reportInfo() {
  const p = app.plans?.[app.sel], view = document.querySelector('.view.on')?.id;
  return [`Version ${VERSION} · ${navigator.userAgent}`, `Fenster ${innerWidth}×${innerHeight} · Ansicht ${view} · Sprache ${S.uiLang}/${S.navLang} · Theme ${document.documentElement.dataset.theme}`,
    `OBD ${obd.connected ? 'verbunden' : 'nicht verbunden'}${obd.data?.soc != null ? ' · SOC ' + obd.data.soc : ''} · GPS ${app.gps ? app.gps.lat.toFixed(3) + ',' + app.gps.lon.toFixed(3) + ' ±' + Math.round(app.gps.acc || 0) + ' m' : '–'}`,
    `Navigation ${nav.active ? 'aktiv → ' + (nav.dest?.name || '') + ' · noch ' + Math.round(((nav.cumd?.at(-1) || 0) - (nav.offM || 0)) / 1000) + ' km' : 'aus'}`,
    p ? `Plan: ${app.locs?.[0]?.name || 'Standort'} → ${app.dest?.name} · ${Math.round(p.rt?.km || 0)} km · ${p.stops.length} Stopps (${p.stops.map(s => s.c.name).join(', ')})` : 'Kein Plan',
    `Einstellungen: minKW ${S.plan.minKW} · Reserve ${S.plan.reserve} · laden bis ${S.plan.chargeTo} · Karte ${S.navMap} · TomTom-Suche ${TT.searchBlocked() ? 'aufgebraucht' : 'ok'}`,
    'Letzte Fehler:', ...(errLog.length ? errLog : ['keine'])].join('\n');
}
$('#btnReport').onclick = () => { $('#reportModal').classList.remove('hidden'); $('#repPreview').textContent = reportInfo(); $('#repStatus').textContent = ''; $('#repText').focus(); };
$('#repClose').onclick = () => $('#reportModal').classList.add('hidden');
$('#repSend').onclick = async () => {
  const text = $('#repText').value.trim(); if (!text) return toast(tl('Bitte kurz beschreiben.', 'Please describe briefly.'));
  $('#repSend').disabled = true; $('#repStatus').textContent = tl('Sende …', 'Sending …');
  try {
    const r = await serverFetch('/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, info: $('#repInfo').checked ? reportInfo() : '' }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Fehler ' + r.status);
    $('#repText').value = ''; $('#reportModal').classList.add('hidden'); toast(tl('Danke! Meldung ist angekommen.', 'Thanks! Report received.'));
  } catch (e) { $('#repStatus').textContent = e.message; } finally { $('#repSend').disabled = false; }
};
async function loadReports() {
  $('#reportList').innerHTML = '<div class="small muted">…</div>';
  try {
    const r = await serverFetch('/admin/reports'); const list = await r.json();
    $('#reportList').innerHTML = list.map(x => `<div class="item"><span class="cdot" style="background:var(--warn)"></span><div><b>${esc(x.name)}</b> · ${new Date(x.t).toLocaleString('de-DE')}<div style="white-space:pre-wrap">${esc(x.text)}</div>${x.info ? `<details class="small muted"><summary>Technische Angaben</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(x.info)}</pre></details>` : ''}</div><button class="btn" data-repdel="${esc(x.id)}" aria-label="Erledigt">✓</button></div>`).join('') || '<div class="small muted">Keine Meldungen.</div>';
    $$('#reportList [data-repdel]').forEach(b => b.onclick = async () => { await serverFetch('/admin/reports/' + b.dataset.repdel, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); loadReports(); });
  } catch (e) { $('#reportList').innerHTML = `<div class="bad small">${esc(e.message)}</div>`; }
}
$('#btnReports').onclick = loadReports;

// ---------------- Parken am Ziel ----------------
const park = { list: [], filter: 'all', center: null, inNav: false };
export async function openParking(inNav = false) {
  const c = inNav ? (nav.dest || app.dest) : app.dest;
  if (!c) return toast(tl('Erst ein Ziel wählen.', 'Choose a destination first.'));
  park.center = app.parkFor?.dest && app.dest?.parking ? app.parkFor.dest : c; park.inNav = inNav;
  $('#parkTitle').textContent = tl('Parken am Ziel', 'Parking at destination');
  $('#parkFor').textContent = tl('Ziel: ', 'Destination: ') + (park.center.name || '').split(',')[0];
  $('#parkModal').classList.remove('hidden');
  await loadParking();
}
async function loadParking() {
  const seq = park.seq = (park.seq || 0) + 1;   // spätere Antworten früherer Suchen verwerfen
  $('#parkList').innerHTML = `<div class="small muted">${tl('Suche Parkplätze …', 'Searching parking …')}</div>`;
  try {
    const P = await import('./parking.js');
    const list = await P.attachCharging(await P.parkingNear(park.center, +$('#parkRadius').value));
    if (seq !== park.seq) return;
    park.list = list; renderParking();
    if (nav.active || park.inNav) { nav.parkList = park.list; nav.drawRoute?.(); }
  } catch (e) { if (seq === park.seq) $('#parkList').innerHTML = `<div class="bad small">${esc(e.message)}</div> <button class="btn small" id="parkRetry">${tl('Nochmal versuchen', 'Try again')}</button>`; $('#parkRetry')?.addEventListener('click', loadParking); }
}
async function renderParking() {
  const P = await import('./parking.js'), f = park.filter;
  const ls = park.list.filter(x => f === 'all' || (f === 'house' && (x.type === 'house' || x.type === 'under')) || (f === 'free' && x.fee === false) || (f === 'charge' && x.charging)).slice(0, 30);
  $('#parkList').innerHTML = ls.map((x, i) => `<div class="item"><span class="ppin ${x.type}">P</span><div><b>${esc(x.name)}</b>
    <div class="small">${P.typeName(x.type)} · ${x.fee === true ? tl('kostenpflichtig', 'paid') : x.fee === false ? tl('kostenlos', 'free') : tl('Gebühr unbekannt', 'fee unknown')}${x.capacity ? ` · ${x.capacity} ${tl('Plätze', 'spaces')}` : ''} · <b>${x.walkMin} min</b> ${tl('zu Fuß', 'walk')} (${x.walkM} m)</div>
    <div class="small muted">${x.hours ? esc(x.hours) : ''}${x.maxheight ? ` · ${tl('max. Höhe', 'max height')} ${esc(x.maxheight)} m` : ''}${x.charging ? ` · <span class="ok">⚡ ${tl('Ladesäule', 'charger')}${x.total ? ` ${x.free}/${x.total} ${tl('frei', 'free')}` : ''}</span>` : ''}</div></div>
    <button class="btn primary" data-park="${i}">${tl('Hinfahren', 'Go')}</button></div>`).join('') || `<div class="small muted">${tl('Keine passenden Parkplätze gefunden. Umkreis vergrößern?', 'No matching parking found. Increase the radius?')}</div>`;
  $$('#parkList [data-park]').forEach(b => b.onclick = async () => {
    const x = ls[+b.dataset.park], target = { name: `P ${x.name}`, lat: x.lat, lon: x.lon, addr: `${P.typeName(x.type)} · ${x.walkMin} min ${tl('zu Fuß zum Ziel', 'walk to destination')}`, parking: true };
    app.parkFor = { dest: park.center, walkMin: x.walkMin };
    $('#parkModal').classList.add('hidden');
    if (park.inNav && nav.active) { try { await app.quickGo(target); } catch (e) { toast(e.message); } }
    else { setDest(target); toast(tl(`Ziel ist jetzt der Parkplatz – ${x.walkMin} min zu Fuß zum eigentlichen Ziel.`, `Destination is now the car park – ${x.walkMin} min walk.`)); }
  });
}
$('#btnPark').onclick = () => openParking(false);
$('#btnNavPark').onclick = () => openParking(true);
$('#parkClose').onclick = () => $('#parkModal').classList.add('hidden');
$('#parkRadius').onchange = () => loadParking();
$$('#parkFilter [data-pf]').forEach(b => b.onclick = () => { park.filter = b.dataset.pf; $$('#parkFilter [data-pf]').forEach(x => x.classList.toggle('on', x === b)); renderParking(); });
// Kurzfassung der eingeklappten Optionen „Route und Laden“
export function renderOptSum() {
  const P = S.plan, en = S.uiLang === 'en';
  const rt = { fastest: en ? 'fastest' : 'schnellste', eco: en ? 'eco' : 'sparsam', shortest: en ? 'shortest' : 'kürzeste' }[P.routeType] || '';
  const av = [P.avoidTolls && (en ? 'no tolls' : 'ohne Maut'), P.avoidMotorways && (en ? 'no motorways' : 'ohne Autobahn'), P.avoidFerries && (en ? 'no ferries' : 'ohne Fähre')].filter(Boolean);
  $('#optSum').textContent = ` · ${rt}, max. ${P.maxSpeed} km/h${av.length ? ', ' + av.join(', ') : ''} · ${en ? 'chargers from' : 'Lader ab'} ${P.minKW} kW, ${en ? 'reserve' : 'Reserve'} ${P.reserve} %, ${en ? 'charge to' : 'laden bis'} ${P.chargeTo} %`;
}
document.querySelector('#planOpts').addEventListener('change', () => setTimeout(renderOptSum, 0));
$('#btnHome').onclick = () => quick('home');
$('#btnWork').onclick = () => quick('work');
$('#btnFav').onclick = () => { if (!app.dest) return toast('Erst ein Ziel wählen.'); saveToBook(app.dest); };
$('#btnHere').onclick = async () => {
  const p = await gpsOnce(); if (!p) return toast('Kein GPS.');
  let name = 'Mein Standort'; try { name = await TT.reverse(p); } catch {}
  setStart({ ...p, name });
};

// Plan-Einstellungen
const bind = [['#inDestSoc', 'destSoc'], ['#inReserve', 'reserve'], ['#inMaxSpeed', 'maxSpeed'], ['#inRouteType', 'routeType'], ['#inMinKW', 'minKW'], ['#inPrefKW', 'prefKW'], ['#inDetour', 'maxDetourKm'], ['#inMinFree', 'minFree'], ['#inChargeTo', 'chargeTo']];
for (const [sel, k] of bind) {
  const el = $(sel); el.value = S.plan[k];
  el.onchange = () => { S.plan[k] = el.type === 'number' || /^\d+$/.test(el.value) ? +el.value : el.value; save(); };
}
$('#inTolls').checked = S.plan.avoidTolls; $('#inTolls').onchange = e => { S.plan.avoidTolls = e.target.checked; save(); };
$('#inMotorways').checked = !!S.plan.avoidMotorways; $('#inMotorways').onchange = e => { S.plan.avoidMotorways = e.target.checked; save(); };
$('#inFerries').checked = !!S.plan.avoidFerries; $('#inFerries').onchange = e => { S.plan.avoidFerries = e.target.checked; save(); };
$('#inOnlyFavs').checked = S.plan.onlyFavs; $('#inOnlyFavs').onchange = e => { S.plan.onlyFavs = e.target.checked; save(); };
function renderProvChips() {
  $('#provChips').innerHTML = allProviders().map(p => {
    const s = S.providers[p.id];
    return `<span class="pchip ${s.on ? '' : 'off'}" data-p="${p.id}"><span class="sw" style="background:${p.color}"></span>${esc(p.name)}<span class="star ${s.fav ? 'on' : ''}" data-star="${p.id}">${s.fav ? '★' : '☆'}</span></span>`;
  }).join('');
}
$('#provChips').onclick = e => {
  const st = e.target.closest('[data-star]');
  if (st) { const s = S.providers[st.dataset.star]; s.fav = !s.fav; if (s.fav) s.on = true; save(); renderProvChips(); return; }
  const c = e.target.closest('[data-p]'); if (!c) return;
  const s = S.providers[c.dataset.p]; s.on = !s.on; save(); renderProvChips();
};
function nowLocal() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }
$('#inDepart').value = nowLocal();

// Akku vom Auto
export function updateCarInfo() {
  const c = obd.connected ? { ...obd.data, t: obd.lastUpdate } : lastCar();
  if (!c || c.soc == null) { $('#carInfo').textContent = S.uiLang === 'en' ? 'No value from the car – tap “Connect OBD” at the top or enter it.' : 'Kein Wert vom Auto – oben „OBD verbinden“ tippen oder eintragen.'; return; }
  const ago = Math.round((Date.now() - c.t) / 60000);
  // Ein alter Wert (z. B. von vor dem Laden) wird nicht mehr automatisch eingetragen – sonst plant die App mit 61 % statt 76 %
  const stale = ago >= 10;
  $('#carInfo').innerHTML = `${tl('Vom Auto', 'From the car')}: <b>${fmtNum(c.soc)} %</b> (${ago < 1 ? tl('gerade', 'just now') : tl('vor ' + ago + ' min', ago + ' min ago')})` + (c.odo ? ` · ${c.odo.toLocaleString(S.uiLang === 'en' ? 'en-GB' : 'de-DE')} km` : '') + (c.batTMax != null ? ` · ${tl('Akku', 'battery')} ${fmtNum(c.batTMax, 0)} °C` : '') +
    (stale ? `<br><b style="color:var(--warn,#e8b84f)">${tl('Wert ist alt – bitte aktuellen Akku eintragen oder OBD verbinden.', 'Value is old – please enter the current battery level or connect OBD.')}</b>` : '');
  if ($('#inSoc')._auto !== false) $('#inSoc').value = stale ? '' : Math.round(c.soc);
}
$('#btnSocAuto').onclick = () => { $('#inSoc')._auto = true; updateCarInfo(); };
$('#inSoc').oninput = () => { $('#inSoc')._auto = false; };

// ---------------- GPS ----------------
const setGps = p => (app.gps = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, heading: p.coords.heading, t: Date.now() });
export function gpsOnce() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(p => res(setGps(p)), () => res(app.gps), { enableHighAccuracy: true, timeout: 10000, maximumAge: 20000 });
  });
}
// Für die Planung genügt eine ungefähre Startposition: nie länger als ~2,5 s warten.
// Reihenfolge: Position der letzten 3 min → frische Messung (bis 2,5 s) → grobe/ältere Position des Browsers → letzte bekannte
export function quickPos(maxWait = 2500) {
  if (app.gps?.t && Date.now() - app.gps.t < 180000) return Promise.resolve(app.gps);
  return new Promise(res => {
    let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    if (!navigator.geolocation) return fin(app.gps || null);
    navigator.geolocation.getCurrentPosition(p => fin(setGps(p)), () => {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    navigator.geolocation.getCurrentPosition(p => { if (!app.gps) setGps(p); }, () => {}, { enableHighAccuracy: false, timeout: maxWait, maximumAge: 3600000 });
    setTimeout(() => fin(app.gps || null), maxWait);
  });
}
// Standort im Hintergrund aktuell halten, damit „Routen berechnen“ sofort loslegen kann
try { navigator.geolocation?.watchPosition(setGps, () => {}, { enableHighAccuracy: true, maximumAge: 30000 }); } catch {}

// ---------------- Planen ----------------
function drawMarkers() {
  layers.clearLayers();
  const pts = [];
  const s = app.start || app.gps;
  if (s) { L.marker([s.lat, s.lon], { icon: pinIcon('A', '#3e6ae1') }).addTo(layers); pts.push([s.lat, s.lon]); }
  app.vias.filter(Boolean).forEach((v, i) => { L.marker([v.lat, v.lon], { icon: pinIcon(i + 1, '#7a6a3a') }).addTo(layers); pts.push([v.lat, v.lon]); });
  if (app.dest) { L.marker([app.dest.lat, app.dest.lon], { icon: pinIcon('🏁', '#222') }).addTo(layers); pts.push([app.dest.lat, app.dest.lon]); }
  if (!app.routes.length && pts.length) pts.length > 1 ? map.fitBounds(pts, { padding: [40, 40] }) : map.setView(pts[0], 11);
}
function status(msg, cls = 'muted') { $('#planStatus').className = 'small mt ' + cls; $('#planStatus').innerHTML = msg; }

export async function plan(opts = {}) {
  if (!app.dest) return toast(tl('Bitte ein Ziel wählen.', 'Please choose a destination.'));
  $('#btnPlan').disabled = true;
  try {
    const t0 = performance.now();
    status(tl('Standort …', 'Location …'));
    // Ampwhere-Daten schon jetzt im Hintergrund holen (sonst wartet die Ladersuche darauf)
    import('./ampwhere.js').then(A => A.ampPrefetch([app.start, app.gps, nav.gps, app.dest, ...app.vias])).catch(() => {});
    // frische Position aus der Navigation nehmen statt neu zu messen
    const fresh = nav.gps && Date.now() - (nav.gps.t || 0) < 120000 ? nav.gps : null;
    const start = app.start || fresh || (await quickPos()) || lastCar()?.pos;
    if (!start) throw new Error(tl('Kein Startpunkt (GPS aus?). Bitte Start eintragen.', 'No start point (GPS off?). Please enter a start.'));
    const locs = [start, ...app.vias.filter(Boolean), app.dest];
    const socIn = +$('#inSoc').value;
    if (!socIn) throw new Error(tl('Bitte Akku bei Start eintragen oder OBD verbinden.', 'Please enter the battery level at start or connect OBD.'));
    app.startSoc = socIn;
    // Wetter läuft parallel zur Routenberechnung; bis es da ist, gilt der letzte Wert
    const weather = Promise.all([TT.temperatureAt(start), TT.temperatureAt(app.dest)]).then(([w1, w2]) => {
      app.tempC = [w1?.t, w2?.t].filter(x => x != null).reduce((a, b, _, arr) => a + b / arr.length, 0) || 15;
    }).catch(() => {});
    if (app.tempC == null) await Promise.race([weather, new Promise(r => setTimeout(r, 1500))]);
    app.tempC = app.tempC ?? 15;
    const factor = S.useFactor ? personalFactor() : 1;
    const dep = new Date($('#inDepart').value);
    const departAt = dep > new Date(Date.now() + 5 * 60000) ? dep.toISOString().slice(0, 19) : null;
    const ropt = { routeType: S.plan.routeType, maxSpeed: S.plan.maxSpeed, avoidTolls: S.plan.avoidTolls, avoidMotorways: S.plan.avoidMotorways, avoidFerries: S.plan.avoidFerries, tempC: app.tempC, factor, departAt, alternatives: opts.keepRoutes ? 0 : 2 };
    const seq = app.planSeq = (app.planSeq || 0) + 1;
    let altP = null;
    if (!opts.keepRoutes) {
      status(tl('Route wird berechnet', 'Calculating route') + (TT.hasKey() ? tl(' (TomTom, mit Verkehr)', ' (TomTom, with traffic)') : ' (OpenStreetMap)') + ' …');
      // Alternativen dauern bei TomTom auf langen Strecken bis zu 5× länger (2.400 km: 11 s statt 2 s).
      // Darum: Hauptroute allein holen und sofort planen, Alternativen parallel nachladen.
      if (ropt.alternatives && TT.hasKey()) altP = TT.route(locs, ropt).catch(() => null);
      app.routes = await TT.route(locs, altP ? { ...ropt, alternatives: 0 } : ropt);
      app.fixed = app.routes.map(() => []);
      app.plans = [];
      if (!opts.keepAvoid) app.avoid = new Set();
    }
    app.locs = locs;
    const departTime = departAt ? dep.getTime() : Date.now();
    app.lastOpt = { ...ropt, startSoc: socIn, departTime };
    Object.assign(TT.searchStats, { along: 0, near: 0, calls: 0, ocm: 0 });
    const idxs = opts.only != null ? [opts.only] : app.routes.map((_, i) => i);
    status(tl(`Ladestopps für ${idxs.length > 1 ? idxs.length + ' Routen' : 'die Route'} …`, `Charging stops for ${idxs.length > 1 ? idxs.length + ' routes' : 'the route'} …`));
    // alle Routen gleichzeitig planen; die erste fertige wird sofort angezeigt
    let shown = false;
    await Promise.all(idxs.map(async i => {
      app.plans[i] = await planFull(app.routes[i], locs, { ...app.lastOpt, fixed: app.fixed[i], avoid: app.avoid, chargers: opts.reuse ? app.plans[i]?.chargers : null });
      if (!shown && opts.only == null) { shown = true; app.sel = i; renderAll(); status(tl(`Route ${'ABC'[i]} fertig – weitere werden berechnet …`, `Route ${'ABC'[i]} ready – calculating more …`)); }
    }));
    if (opts.only == null) app.sel = bestIndex();
    const n = app.plans.reduce((a, p) => a + (p?.chargers?.length || 0), 0);
    const errs = [...new Set(app.plans.flatMap(p => p?.searchErrors || []))];
    if (!n && errs.length) { status(tl('Keine Ladestationen gefunden. TomTom meldet: ', 'No charging stations found. TomTom reports: ') + esc(errs.slice(0, 3).join(' / ')), 'bad'); renderAll(); return; }
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    if (altP) addAlternatives(altP, seq, locs, t0);
    const more = altP ? MORE() : '';
    if (app.plans.every(p => !p || p.noCharge)) { status(tl(`Fertig in ${secs} s: Der Akku reicht bis zum Ziel, keine Ladestopps nötig · ${fmtNum(app.tempC, 0)} °C.`, `Done in ${secs} s: the battery reaches the destination, no charging stops needed · ${fmtNum(app.tempC, 0)} °C.`) + more); renderAll(); return; }
    const st = TT.searchStats, en = S.uiLang === 'en';
    status(en
      ? `Done in ${secs} s: ${n} chargers found along the routes${TT.hasKey() ? ` (route search ${st.along}, area search ${st.near}${TT.hasOCM() ? `, Open Charge Map ${st.ocm || 0}` : ''}, ${st.calls} requests${errs.length ? ' · error: ' + esc(errs[0]) : ''}), live availability from TomTom` : ' (OpenStreetMap, no availability)'}. Driving times ${TT.hasKey() ? 'incl. current traffic' : 'without traffic'} · ${fmtNum(app.tempC, 0)} °C · factor ${fmtNum(factor, 2)}.${more}`
      : `Fertig in ${secs} s: ${n} Lader entlang der Strecken gefunden${TT.hasKey() ? ` (Streckensuche ${st.along}, Umkreissuche ${st.near}${TT.hasOCM() ? `, Open Charge Map ${st.ocm || 0}` : ''}, ${st.calls} Abfragen${errs.length ? ' · Fehler: ' + esc(errs[0]) : ''}), Belegung live von TomTom` : ' (OpenStreetMap, ohne Belegung)'}. Fahrzeiten ${TT.hasKey() ? 'inkl. aktuellem Verkehr' : 'ohne Verkehr'} · ${fmtNum(app.tempC, 0)} °C · Faktor ${fmtNum(factor, 2)}.${more}`);
    renderAll();
  } catch (e) {
    console.error(e); status(tl('Fehler: ', 'Error: ') + esc(e.message), 'bad');
  } finally { $('#btnPlan').disabled = false; }
}
// Alternativrouten nachträglich dazunehmen (nur wenn inzwischen nicht neu geplant wurde)
async function addAlternatives(altP, seq, locs, t0) {
  const alts = await altP;
  if (seq !== app.planSeq || !alts) return;
  const fresh = alts.filter(r => !app.routes.some(x => Math.abs(x.km - r.km) < 1 && Math.abs(x.sec - r.sec) < 120));
  if (!fresh.length) { setStatusMore(''); return; }
  await Promise.all(fresh.slice(0, 2).map(async r => {
    const plan = await planFull(r, locs, { ...app.lastOpt, fixed: [], avoid: app.avoid, chargers: null }).catch(() => null);
    if (seq !== app.planSeq || !plan) return;
    app.routes.push(r); app.fixed.push([]); app.plans.push(plan);
    renderAll();
  }));
  if (seq === app.planSeq) { const k = app.routes.length - 1, t = ((performance.now() - t0) / 1000).toFixed(1); setStatusMore(tl(` · ${k} Alternative${k === 1 ? '' : 'n'} nach ${t} s`, ` · ${k} alternative${k === 1 ? '' : 's'} after ${t} s`)); }
}
const MORE = () => tl(' · Alternativen werden noch gesucht …', ' · still looking for alternatives …');
function setStatusMore(txt) { const el = $('#planStatus'); el.innerHTML = el.innerHTML.replace(MORE(), txt); }
function bestIndex() { let b = 0; app.plans.forEach((p, i) => { if (p && (!app.plans[b] || p.totalSec < app.plans[b].totalSec)) b = i; }); return b; }

$('#btnNavStart').onclick = () => { nav.start(); showView('nav'); };
$('#btnPlan').onclick = () => plan();
$('#btnClear').onclick = () => {
  app.routes = []; app.plans = []; app.vias = []; renderVias(); setDest(null);
  $('#routeCards').innerHTML = ''; $('#schedule').classList.add('hidden'); $('#chartCard').classList.add('hidden'); status('');
  drawMarkers();
};

// ---------------- Darstellung ----------------
export function renderAll() { renderCards(); renderMap(); renderChart(); renderSchedule(); }
// Kosten der ganzen Fahrt: Ladestopps zum Stationspreis + übrige Energie zum Strompreis zu Hause (+ Ladeverluste)
function routeCost(p) {
  const charged = p.stops.reduce((a, s) => a + (s.kWh || 0), 0);
  const rest = Math.max(0, (p.kWh || 0) - charged) * (1 + (S.lossPct || 0) / 100);
  return (p.cost || 0) + toDisplay(rest * (S.homePrice || 0), S.homeCur || 'EUR');
}
function renderCards() {
  $('#routeCards').innerHTML = app.plans.map((p, i) => {
    if (!p) return '';
    const fastest = i === bestIndex();
    return `<div class="rcard ${i === app.sel ? 'sel' : ''}" data-i="${i}">
      <div class="head"><b>Route ${'ABC'[i]}</b>${fastest ? `<span class="badge">${tl('Schnellste', 'Fastest')}</span>` : ''}</div>
      <div class="big">${fmtDur(p.totalSec)}</div>
      <div class="kv">
        <span>${tl('Strecke', 'Distance')}</span><span>${fmtNum(p.km, 0)} km</span>
        <span>${tl('Fahrzeit', 'Driving time')}</span><span>${fmtDur(p.driveSec)}</span>
        <span>${tl('Verbrauch', 'Consumption')}</span><span>${fmtNum(p.kWh)} kWh · ${fmtNum(p.kWh / p.km * 100)}/100</span>
        <span>${tl('Verkehr', 'Traffic')}</span><span>${p.delaySec > 60 ? '+' + fmtDur(p.delaySec) + tl(' Stau', ' jam') : tl('frei', 'clear')}</span>
        <span>${tl('Ladestopps', 'Charging stops')}</span><span>${p.stops.length} · ${fmtDur(p.chargeMin * 60)}</span>
        <span>${tl('Ladekosten', 'Charging cost')}</span><span>${p.cost ? money(p.cost) : '–'}</span>
        <span>${tl('Kosten gesamt ≈', 'Total cost ≈')}</span><span>${money(routeCost(p))}</span>
        <span>${tl('Ankunft', 'Arrival')}</span><span>${fmtTime(p.arrival)} · ${p.feasible ? Math.round(p.arriveSoc) + ' %' : `<b class="bad">${tl('nicht erreichbar', 'not reachable')}</b>`}</span>
      </div>
      ${p.feasible ? '' : `<div class="warnbox">${tl('Nicht durchplanbar – siehe Hinweise', 'Not plannable – see notes')}</div>`}
    </div>`;
  }).join('');
  $$('#routeCards .rcard').forEach(c => c.onclick = () => { app.sel = +c.dataset.i; renderAll(); });
}
function renderMap() {
  drawMarkers();
  const bounds = [];
  app.plans.forEach((p, i) => {
    if (!p || i === app.sel) return;
    L.polyline((p.rt2 || p.rt).points.map(q => [q.lat, q.lon]), { color: '#8a9099', weight: 5, opacity: .6 }).addTo(layers).on('click', () => { app.sel = i; renderAll(); });
  });
  const p = app.plans[app.sel]; if (!p) return;
  const pts = (p.rt2 || p.rt).points.map(q => [q.lat, q.lon]);
  L.polyline(pts, { color: '#1b3a66', weight: 9, opacity: .9 }).addTo(layers);
  L.polyline(pts, { color: '#4c8dff', weight: 6 }).addTo(layers);
  // Stau-Abschnitte
  for (const t of (p.rt2 || p.rt).traffic || []) {
    if (t.sec < 60) continue;
    L.polyline((p.rt2 || p.rt).points.slice(t.from, t.to + 1).map(q => [q.lat, q.lon]), { color: t.sec > 600 ? '#e8463a' : '#e8b84f', weight: 7 }).addTo(layers).bindTooltip(`+${fmtDur(t.sec)}`);
  }
  // alle Lader klein, gewählte Stopps groß
  const chosen = new Set(p.stops.map(s => s.c.id));
  for (const c of p.chargers) {
    if (chosen.has(c.id)) continue;
    L.marker([c.lat, c.lon], { icon: L.divIcon({ className: '', html: `<div class="cdot" style="background:${c.prov.color}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }) })
      .addTo(layers).bindPopup(() => chargerPopup(c, p));
  }
  p.stops.forEach((s, i) => L.marker([s.c.lat, s.c.lon], { icon: pinIcon(i + 1, s.c.prov.color), zIndexOffset: 1000 }).addTo(layers).bindPopup(() => chargerPopup(s.c, p, i)));
  bounds.push(...pts);
  map.fitBounds(bounds, { padding: [30, 30] });
}
function chargerPopup(c, p, stopIdx) {
  const div = document.createElement('div');
  const a = c.avail;
  div.innerHTML = `<b>${esc(c.name)}</b><br><span style="color:#666">${esc(c.address)}</span><br>${esc(c.prov.name)} · ${Math.round(c.maxKW)} kW · km ${fmtNum(c.offM / 1000, 0)}${c.detourM ? tl(' · Umweg ', ' · detour ') + fmtNum(c.detourM / 1000) + ' km' : ''}` +
    (a?.known ? `<br><b style="color:${a.avail ? '#1a8a4a' : '#c33'}">${tl(`${a.avail} von ${a.total} frei`, `${a.avail} of ${a.total} free`)}</b>` : '') +
    (() => { const pr = priceFor(c); return pr.price ? `<br>${fmtNum(pr.price, 2)} ${pr.cur}/kWh${pr.text && pr.perSession != null ? ' ' + esc(pr.text) : ''} <span style="color:#888">(${esc(pr.src)})</span>` : ''; })() +
    `<div class="popBtns">${stopIdx == null ? `<button data-a="use">${tl('Als Ladestopp nehmen', 'Use as charging stop')}</button>` : `<button data-a="avoid">${tl('Diesen Stopp meiden', 'Avoid this stop')}</button>`}<button data-a="g">Google Maps</button></div>`;
  div.onclick = e => {
    const act = e.target.dataset.a; if (!act) return;
    if (act === 'g') window.open(gmaps(c), '_blank');
    if (act === 'use') useCharger(c);
    if (act === 'avoid') avoidStop(stopIdx);
    map.closePopup();
  };
  return div;
}
// Stopp tauschen: alle Stopps vor dem neuen Lader bleiben, ab da wird neu geplant
// Der gewählte Lader ERSETZT einen Stopp: den, zu dem er als Ausweichlader angeboten wurde (i), sonst den nächstgelegenen.
// (Früher blieben alle Stopps davor stehen – lag der alte Stopp davor, wurde der neue gar nicht übernommen.)
export async function useCharger(c, i) {
  if (!c) return toast(tl('Lader nicht gefunden – bitte neu berechnen', 'Charger not found – please recalculate'));
  const p = app.plans[app.sel];
  if (i == null || !p.stops[i]) i = p.stops.length ? p.stops.reduce((b, s, k) => Math.abs(s.c.offM - c.offM) < Math.abs(p.stops[b].c.offM - c.offM) ? k : b, 0) : 0;
  const keep = p.stops.slice(0, i).filter(s => s.c.offM < c.offM).map(s => ({ id: s.c.id, target: s.target }));
  app.fixed[app.sel] = [...keep, { id: c.id }];
  status(tl(`${c.name} wird eingeplant …`, `Planning with ${c.name} …`));
  await plan({ keepRoutes: true, only: app.sel, reuse: true });
}
// Meiden: alle Einträge am selben Standort sperren (viele Stationen kommen doppelt aus Ampwhere und Open Charge Map)
const sameSite = (a, b) => TT.dist(a, b) < 200;
async function avoidStop(i) {
  const p = app.plans[app.sel], c0 = p.stops[i].c;
  for (const c of p.chargers || []) if (c.id === c0.id || sameSite(c, c0)) app.avoid.add(c.id);
  app.avoid.add(c0.id);
  app.fixed[app.sel] = p.stops.slice(0, i).map(s => ({ id: s.c.id, target: s.target }));
  await plan({ keepRoutes: true, only: app.sel, reuse: true });
}
async function setTarget(i, target) {
  const p = app.plans[app.sel];
  app.fixed[app.sel] = p.stops.slice(0, i + 1).map((s, k) => ({ id: s.c.id, target: k === i ? target : s.target }));
  await plan({ keepRoutes: true, only: app.sel, reuse: true });
}

function renderChart() {
  const p = app.plans[app.sel]; if (!p) return;
  $('#chartCard').classList.remove('hidden');
  const prof = socProfile(p, app.startSoc);
  const W = 900, H = 220, pl = 44, pr = 10, pt = 14, pb = 26, maxKm = p.cum.d[p.cum.d.length - 1] / 1000;
  const x = km => pl + km / maxKm * (W - pl - pr), y = s => pt + (100 - s) / 100 * (H - pt - pb);
  let path = prof.map((q, i) => `${i ? 'L' : 'M'}${x(q.km).toFixed(1)},${y(Math.max(-5, q.soc)).toFixed(1)}`).join('');
  let grid = [0, 25, 50, 75, 100].map(s => `<line x1="${pl}" x2="${W - pr}" y1="${y(s)}" y2="${y(s)}" stroke="currentColor" opacity=".15"/><text x="${pl - 6}" y="${y(s) + 4}" text-anchor="end" font-size="12" fill="currentColor" opacity=".6">${s}%</text>`).join('');
  for (let k = 0; k <= maxKm; k += maxKm > 600 ? 200 : 100) grid += `<text x="${x(k)}" y="${H - 6}" text-anchor="middle" font-size="12" fill="currentColor" opacity=".6">${k} km</text>`;
  const res = `<line x1="${pl}" x2="${W - pr}" y1="${y(S.plan.reserve)}" y2="${y(S.plan.reserve)}" stroke="#e8463a" stroke-dasharray="6 5"/>`;
  const marks = prof.filter(q => q.stop).map(q => `<circle cx="${x(q.km)}" cy="${y(q.soc)}" r="11" fill="#4c8dff"/><text x="${x(q.km)}" y="${y(q.soc) + 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${q.stop}</text>`).join('');
  $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${res}<path d="${path}" fill="none" stroke="#3e6ae1" stroke-width="3"/>${marks}</svg>`;
}

export function slotsHTML(a) {
  if (!a) return `<div class="small muted">${tl('Belegung: keine Live-Daten für diese Station', 'Availability: no live data for this station')}</div>`;
  if (!a.known) return `<div class="small muted">${tl('Belegung: Betreiber meldet keinen Status', 'Availability: operator reports no status')}</div>`;
  const slots = [];
  for (const q of a.per?.length ? a.per : [{ kw: '', avail: a.avail || 0, occ: a.occ || 0, oos: a.oos || 0, unk: a.unk || 0 }]) {
    for (let i = 0; i < q.avail; i++) slots.push(`<span class="slot">${tl('frei', 'free')}${q.kw ? ' ' + Math.round(q.kw) : ''}</span>`);
    for (let i = 0; i < q.occ; i++) slots.push(`<span class="slot occ">${tl('belegt', 'busy')}</span>`);
    for (let i = 0; i < q.oos; i++) slots.push(`<span class="slot oos">${tl('gestört', 'faulty')}</span>`);
    for (let i = 0; i < q.unk; i++) slots.push(`<span class="slot unk">?</span>`);
  }
  const col = a.avail >= S.plan.minFree ? 'ok' : a.avail ? 'warn' : 'bad';
  return `<div class="${col}"><b>${tl(`Jetzt ${a.avail} von ${a.total} Ladepunkten frei`, `Now ${a.avail} of ${a.total} charge points free`)}</b>${a.oos ? ` · ${a.oos} ${tl('gestört', 'faulty')}` : ''}</div><div class="slots">${slots.join('')}</div><div class="small muted">${tl('Quelle', 'Source')}: ${a.src || 'TomTom'} · ${tl('abgerufen', 'fetched')} ${fmtTime(a.at)}</div>`;
}
function preheatHint(s) {
  const bat = lastCar()?.batTMax;
  if ((bat != null && bat >= 25) || (app.tempC ?? 15) > 20) return '';
  const on = s.eta - 25 * 60000;
  return `<div class="small">❄ Akku vorwärmen: um <b>${fmtTime(on)}</b> einschalten (ca. 25 min vor Ankunft${bat != null ? ', Akku jetzt ' + Math.round(bat) + ' °C' : ''}) – dann lädt er von Anfang an schnell.</div>`;
}
// Vignetten und Maut für die Länder der Route
function tollHTML(p, route) {
  if (!route?.countries?.length) return '';
  const notes = tollNotes(route.countries, app.lastOpt?.departTime || Date.now()); if (!notes.length) return '';
  const today = todayISO();
  return `<div class="tolls"><h3>${tl('Maut und Vignetten', 'Tolls and vignettes')}</h3>` + notes.map(n => {
    const need = n.kind === 'vignette' || n.kind === 'exempt';
    const state = !need ? `<span class="muted">${tl('Maut an der Strecke', 'pay on the road')}</span>`
      : n.ok ? `<span class="ok">✓ ${n.kind === 'exempt' ? tl('angemeldet', 'registered') : tl('gültig bis', 'valid until')} ${n.kind === 'exempt' ? '' : new Date(n.until).toLocaleDateString(S.uiLang === 'en' ? 'en-GB' : 'de-DE')}</span>`
      : `<span class="warn">${n.kind === 'exempt' ? tl('Befreiung anmelden!', 'Register exemption!') : tl('Vignette nötig', 'Vignette needed')}</span>`;
    return `<div class="toll"><b>${n.cc}</b><div><div><b>${esc(n.nameT)}</b> · ${state}</div><div class="small muted">${esc(n.whatT)}</div>
      ${need ? `<div class="row small" style="margin-top:6px;gap:6px">${n.url ? `<a class="btn small" style="margin:0" target="_blank" rel="noopener" href="${n.url}">${n.kind === 'exempt' ? tl('Anmelden', 'Register') : tl('Kaufen', 'Buy')} ↗</a>` : ''}
        ${n.kind === 'exempt' ? `<label class="check" style="margin:0"><input type="checkbox" data-vig="${n.iso}" data-perm="1" ${n.ok ? 'checked' : ''}> ${tl('ist angemeldet', 'is registered')}</label>`
        : `<label style="margin:0">${tl('gültig bis', 'valid until')}</label><input type="date" data-vig="${n.iso}" min="${today}" max="2099-12-31" value="${n.until || ''}" style="max-width:170px;min-height:38px;padding:4px 8px">`}</div>` : ''}</div></div>`;
  }).join('') + `<div class="small ${tollsStale() ? 'warn' : 'muted'}">${tl('Regeln Stand', 'Rules as of')} ${new Date(tollsUpdated).toLocaleDateString(S.uiLang === 'en' ? 'en-GB' : 'de-DE')}${tollsStale() ? tl(' – älter als 6 Monate, bitte auf den offiziellen Seiten prüfen', ' – older than 6 months, please check the official sites') : tl(' · wird monatlich geprüft; maßgeblich sind die offiziellen Seiten', ' · checked monthly; the official sites are authoritative')}</div></div>`;
}
tollsReady.then(() => { if (app.plans?.length) renderSchedule(); });
// Fahrplan: Datum erst übernehmen, wenn es vollständig ist; neu zeichnen erst beim Verlassen des Feldes (sonst springt der Fokus weg)
document.addEventListener('change', e => {
  const el = e.target.closest('[data-vig]'); if (!el) return;
  if (el.dataset.perm) { setVignette(el.dataset.vig, el.checked ? '2099-12-31' : ''); renderSchedule(); return; }
  if (!isDate(el.value)) return;
  setVignette(el.dataset.vig, el.value, undefined, null); el.dataset.dirty = '1';
  if (el !== document.activeElement) renderSchedule();
});
document.addEventListener('focusout', e => {
  const el = e.target.closest?.('input[type=date][data-vig]'); if (!el) return;
  if (el.dataset.dirty) renderSchedule(); else if (el.value && !isDate(el.value)) el.value = vignette(el.dataset.vig)?.until || '';
});
// Was gibt es am Ladestopp? (lädt im Hintergrund, verzögert die Planung nicht)
async function fillAmenities(p) {
  if (!p?.stops?.length) return;
  const A = await import('./amenities.js');
  let res; try { res = await A.amenitiesAt(p.stops.map(s => s.c)); } catch { return; }
  if (app.plans[app.sel] !== p) return;
  const L = { food: ['Restaurant', 'Restaurant'], fast: ['Imbiss', 'Fast food'], cafe: ['Café', 'Café'], shop: ['Einkaufen', 'Shop'], wc: ['WC', 'WC'], fuel: ['Tankstelle', 'Fuel station'] };
  res.forEach((r, i) => {
    const el = $('#am' + i); if (!el) return;
    const parts = ['food', 'fast', 'cafe', 'shop', 'wc', 'fuel'].filter(k => r[k].length).map(k => {
      const n = r[k][0]; const lbl = tl(...L[k]);
      return `<span class="amenity" title="${esc(r[k].slice(0, 5).map(x => (x.name || lbl) + ' · ' + x.d + ' m').join('\n'))}">${lbl}${r[k].length > 1 ? ' ' + r[k].length : ''}${n.name ? ` <span class="muted">(${esc(n.name.slice(0, 22))}${r[k].length > 1 ? ' …' : ''}, ${n.d} m)</span>` : ` <span class="muted">${n.d} m</span>`}</span>`;
    });
    // Lader an Tankstellen/Raststätten (Petrom, OMV, Rompetrol, MOL …): Shop und WC sind praktisch immer da
    const atFuel = /petrom|omv|rompetrol|mol\b|lukoil|shell|socar|gazprom|nis\b|eko\b|aral|esso|jet\b|avia|orlen|benzinostation|raststätte|rasthof|autogrill|area de servicio/i.test(p.stops[i].c.name || '') || r.fuel.some(f => f.d < 120);
    if (atFuel && !r.wc.length) parts.push(`<span class="amenity">${tl('Tankstelle: Shop und WC', 'Fuel station: shop and WC')}</span>`);
    else if (r.wcAtFuel) parts.push(`<span class="amenity">${tl('WC an der Tankstelle', 'WC at fuel station')}</span>`);
    el.innerHTML = parts.length ? `<b>${tl('In Gehweite', 'Within walking distance')}:</b> ` + parts.join(' ') : `<span class="muted">${tl('In Gehweite nichts eingetragen (OpenStreetMap).', 'Nothing listed within walking distance (OpenStreetMap).')}</span>`;
  });
}
function renderSchedule() {
  const p = app.plans[app.sel]; const box = $('#schedule');
  if (!p) { box.classList.add('hidden'); $('#btnNavStart').classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const start = app.locs[0];
  const route = (p.rt2 || p.rt);
  $('#btnNavStart').classList.remove('hidden');
  let html = `<h2>${tl('Fahrplan', 'Schedule')}</h2><div class="row"><a class="btn" target="_blank" href="${gmapsRoute(p)}">${tl('In Google Maps öffnen', 'Open in Google Maps')}</a></div>`;
  html += p.warnings.map(w => `<div class="warnbox">${esc(w)}</div>`).join('');
  html += tollHTML(p, route);
  html += `<div class="stop"><div class="t">${fmtTime(app.lastOpt.departTime)}</div><div><h3>${esc(start.name || tl('Standort des Autos', 'Car location'))}</h3><div class="small muted">${tl('Start mit', 'Start with')} ${app.startSoc} %</div></div></div>`;
  p.stops.forEach((s, i) => {
    const c = s.c, opts = [s.target, 60, 65, 70, 75, 80, 85, 90, 95, 100].filter((v, k, a) => a.indexOf(v) === k && v > s.arriveSoc).sort((a, b) => a - b);
    html += `<div class="stop" data-s="${i}"><div class="t">${s.eta ? fmtTime(s.eta) : ''}</div><div>
      <h3><span class="sw" style="background:${c.prov.color}"></span>${i + 1}. ${esc(c.name)}</h3>
      <div class="small muted">${esc(c.address)}</div>
      <div class="small">${esc(c.prov.name)} · ${Math.round(c.maxKW)} kW · km ${fmtNum(s.offKm, 0)}${c.connectors?.length ? ' · ' + c.connectors.length + tl(' Anschlüsse', ' connectors') : ''} · ${tl('Quelle', 'source')} ${c.src === 'OCM' ? 'Open Charge Map' : c.src}${S.providers[c.prov.id]?.credit > 0 ? ' · <b class="ok">' + tl('Guthaben ', 'Credit ') + S.providers[c.prov.id].credit + ' ' + (S.providers[c.prov.id].cur || '') + '</b>' : ''}</div>
      ${s.detourMin > 1 ? `<div class="small">↪ ${tl(`${fmtNum((c.detourM || 0) / 1000)} km neben der Strecke – Umweg ca. ${Math.round(s.detourMin)} min (in der Zeit enthalten)`, `${fmtNum((c.detourM || 0) / 1000)} km off the route – detour approx. ${Math.round(s.detourMin)} min (included in the time)`)}</div>` : ''}
      <div>${tl('Ankunft', 'Arrival')} <b>${Math.round(s.arriveSoc)} %</b> → ${tl('laden auf', 'charge to')} <select data-target="${i}">${opts.map(v => `<option ${v === s.target ? 'selected' : ''}>${v}</option>`).join('')}</select> % · ${tl('ca.', 'approx.')} <b>${Math.round(s.min)} min</b></div>
      <div class="small">${fmtNum(s.kWh)} kWh ≈ ${s.costNative ? money(s.costNative, s.cur) + (s.cur !== S.currency ? ' (' + money(s.cost) + ')' : '') : tl('– (Preis fehlt)', '– (price missing)')} · ${s.price ? fmtNum(s.price, 2) + ' ' + s.cur + '/kWh' : ''} <span class="muted">(${esc(s.priceSrc || '')})</span> <button class="btn small" style="margin:0;min-height:32px" data-pe-open="${i}">${tl('✎ Preis', '✎ Price')}</button>${isAC(c) ? ' · <b>AC</b> (max. ' + (S.vehicle.acMaxKW || 11) + ' kW)' : ''}</div>
      ${priceEditor(c, i)}
      ${s.eta ? preheatHint(s) : ''}
      <div class="avail" id="av${i}">${slotsHTML(c.avail)}</div>
      <div class="amen small" id="am${i}"></div>
      ${s.eta && Date.now() < s.eta - 10 * 60000 ? `<div class="small muted">${tl(`Momentaufnahme – bis zur Ankunft um ${fmtTime(s.eta)} kann sich das ändern.`, `Snapshot – this may change by your arrival at ${fmtTime(s.eta)}.`)}</div>` : ''}
      <div class="acts"><button class="btn" data-refresh="${i}">${tl('Aktualisieren', 'Refresh')}</button><button class="btn" data-alts="${i}">${tl('Ausweichlader', 'Alternatives')} (${s.alts.length})</button><a class="btn" target="_blank" href="${gmaps(c)}">Google Maps</a><button class="btn" data-avoid="${i}">${tl('Diesen Stopp meiden', 'Avoid this stop')}</button></div>
      <div class="alts hidden" id="alts${i}">${s.alts.map(a => `<div class="alt"><div><b>${esc(a.name)}</b><div class="small muted">${esc(a.prov.name)} · ${Math.round(a.maxKW)} kW · km ${fmtNum(a.offM / 1000, 0)}${a.detourM ? tl(' · Umweg ', ' · detour ') + fmtNum(a.detourM / 1000) + ' km' : ''}<span data-av="${esc(String(a.id))}">${a.avail?.known ? ` · <span class="${a.avail.avail ? 'ok' : 'bad'}">${a.avail.avail}/${a.avail.total} ${tl('frei', 'free')}</span>` : ''}</span></div></div><button class="btn" data-use="${esc(String(a.id))}">${tl('Nehmen', 'Use')}</button></div>`).join('') || `<div class="small muted">${tl('Keine anderen Lader in Reichweite.', 'No other chargers in range.')}</div>`}</div>
    </div></div>`;
  });
  html += `<div class="stop"><div class="t">${fmtTime(p.arrival)}</div><div><h3>🏁 ${esc(app.dest.name)}</h3><div class="small muted">${p.feasible ? tl('Ankunft mit ', 'Arrival with ') + Math.round(p.arriveSoc) + ' %' : tl('Mit diesem Plan nicht erreichbar', 'Not reachable with this plan')}</div></div></div>`;
  box.innerHTML = html;
  fillAmenities(p);

  box.querySelectorAll('[data-target]').forEach(el => el.onchange = () => setTarget(+el.dataset.target, +el.value));
  box.querySelectorAll('[data-avoid]').forEach(el => el.onclick = () => avoidStop(+el.dataset.avoid));
  box.querySelectorAll('[data-pe-open]').forEach(el => el.onclick = () => $('#pe' + el.dataset.peOpen).classList.toggle('hidden'));
  box.querySelectorAll('[data-pesave]').forEach(el => el.onclick = () => {
    const i = +el.dataset.pesave, c = p.stops[i].c, ed = $('#pe' + i), g = n => ed.querySelector(`[data-pe="${n}"]`).value;
    if (!+g('price')) return toast(tl('Preis eintragen.', 'Enter a price.'));
    S.stationPrices[stationKey(c)] = { name: c.name + (c.address ? ', ' + c.address.split(',')[0] : ''), provider: c.prov.id, price: +g('price'), cur: g('cur'), ac: +g('ac') || 0, night: +g('nprice') ? { price: +g('nprice'), from: g('nfrom'), to: g('nto') } : null, updated: Date.now() };
    save(); toast(tl('Preis für ' + c.name + ' gespeichert', 'Price for ' + c.name + ' saved')); plan({ keepRoutes: true, only: app.sel, reuse: true });
  });
  box.querySelectorAll('[data-pedel]').forEach(el => el.onclick = () => { delete S.stationPrices[stationKey(p.stops[+el.dataset.pedel].c)]; save(); plan({ keepRoutes: true, only: app.sel, reuse: true }); });
  box.querySelectorAll('[data-alts]').forEach(el => el.onclick = async () => {
    const i = +el.dataset.alts, box2 = $('#alts' + i); box2.classList.toggle('hidden');
    // Belegung der Ausweichlader nachladen
    // nur die Belegungs-Angaben auffrischen, nicht die ganze Liste neu zeichnen – sonst geht ein Tipp auf „Nehmen“ ins Leere
    const s = p.stops[i];
    await Promise.allSettled(s.alts.slice(0, 10).filter(a => hasLive(a) && !a.avail).map(async a => {
      a.avail = await liveAvail(a);
      const el2 = box2.querySelector(`[data-av="${CSS.escape(String(a.id))}"]`);
      if (el2 && a.avail?.known) el2.innerHTML = ` · <span class="${a.avail.avail ? 'ok' : 'bad'}">${a.avail.avail}/${a.avail.total} ${tl('frei', 'free')}</span>`;
    }));
  });
  box.querySelectorAll('[data-use]').forEach(el => el.onclick = () => { const i = +el.closest('.alts')?.id.replace('alts', ''); useCharger(p.chargers.find(c => c.id === el.dataset.use) || p.stops[i]?.alts.find(c => c.id === el.dataset.use), Number.isFinite(i) ? i : null); });
  box.querySelectorAll('[data-refresh]').forEach(el => el.onclick = async () => {
    const s = p.stops[+el.dataset.refresh];
    if (!hasLive(s.c)) return toast(tl('Für diese Station gibt es keine Live-Belegung.', 'No live availability for this station.'));
    try { s.c.avail = await liveAvail(s.c, 0); $('#av' + el.dataset.refresh).innerHTML = slotsHTML(s.c.avail); } catch (e) { toast(e.message); }
  });
}
function gmapsRoute(p) {
  const o = app.locs[0], d = app.dest;
  const wps = [...app.vias.filter(Boolean), ...p.stops.map(s => s.c)].sort((a, b) => (a.offM || 0) - (b.offM || 0)).map(w => `${w.lat},${w.lon}`).join('|');
  return `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lon}&destination=${d.lat},${d.lon}${wps ? '&waypoints=' + encodeURIComponent(wps) : ''}&travelmode=driving`;
}

// ---------------- OBD-Anzeige ----------------
function obdChip(level, text) { const c = $('#obdChip'); c.className = 'chip ' + (level || '') + (!obd.connected && obd.supported && level !== 'ok' ? ' cta' : ''); $('#obdText').textContent = text; }
if (!obd.connected && obd.supported) $('#obdChip').classList.add('cta');
// OBD-Chip: veraltete Werte sichtbar machen (verbunden, aber nichts Neues mehr)
setInterval(() => { if (obd.connected && obd.age != null && obd.age > 10) obdChip('warn', tl(`OBD: Werte ${Math.round(obd.age)} s alt`, `OBD: data ${Math.round(obd.age)} s old`)); }, 3000);
// Internet-Status oben anzeigen
import('./net.js').then(({ net }) => { const upd = () => $('#netChip').classList.toggle('hidden', net.online); net.addEventListener('change', upd); upd(); });
$('#obdChip').onclick = () => obd.connected ? showView('settings', 'vehicle') : obd.connect(true);
obd.addEventListener('status', e => { const m = $('#obdMsg'); if (m) m.textContent = e.detail.msg; });
obd.addEventListener('status', e => obdChip(e.detail.level === 'ok' ? 'ok' : e.detail.level === 'bad' ? 'bad' : 'warn', e.detail.msg.length > 28 ? e.detail.msg.slice(0, 28) + '…' : e.detail.msg));
obd.addEventListener('data', e => {
  const d = e.detail;
  if (d.soc != null) obdChip('ok', `${fmtNum(d.soc)} %` + (d.batTMax != null ? ` · ${Math.round(d.batTMax)} °C` : ''));
  const keep = { soc: d.soc, odo: d.odo, batTMax: d.batTMax, batTMin: d.batTMin, t: Date.now(), pos: app.gps };
  try { localStorage.setItem(LAST, JSON.stringify(keep)); } catch {}
  updateCarInfo(); renderObdLive();
});
function renderObdLive() {
  const d = obd.data, el = $('#obdLive'); if (!el) return;
  const f = (l, v, u = '') => `<div class="stat"><div class="lbl">${l}</div><div class="v">${v ?? '–'}<small> ${v != null ? u : ''}</small></div></div>`;
  el.innerHTML = f('Ladestand', d.soc != null ? fmtNum(d.soc) : null, '%') + f('Akku max/min', d.batTMax != null ? `${d.batTMax}/${d.batTMin ?? '–'}` : null, '°C') +
    f('Leistung', d.powerKW != null ? fmtNum(d.powerKW) : null, 'kW') + f('Tempo', d.speed != null ? Math.round(d.speed) : null, 'km/h') +
    f('Spannung', d.hvV != null ? fmtNum(d.hvV, 0) : null, 'V') + f('Strom', d.hvA != null ? fmtNum(d.hvA) : null, 'A') +
    f('Kilometerstand', d.odo != null ? d.odo.toLocaleString('de-DE') : null, 'km') + f('Akku-Gesundheit', d.soh != null ? fmtNum(d.soh) : null, '%');
}

// ---------------- Einstellungen ----------------
const VEH = [['capacity', 'Nutzbare Akkukapazität (kWh)'], ['weight', 'Gewicht inkl. Insassen (kg)'], ['cwA', 'Luftwiderstand cw·A (m²)'], ['roll', 'Rollwiderstand'], ['eff', 'Antriebswirkungsgrad (0–1)'], ['recup', 'Rekuperation (0–1)'], ['base', 'Grundlast (kW)'], ['heat', 'Heizung je °C unter 20 °C (kW)'], ['maxKW', 'Max. Ladeleistung (kW)']];
// ---- Zugang (Zugangscode) und Testerverwaltung ----
const inviteLink = code => location.origin + location.pathname + '#invite=' + code;
const inviteMail = (name, code) => 'mailto:?subject=' + encodeURIComponent('EV Routeplaner – acces / Zugang') + '&body=' + encodeURIComponent(
  `Salut ${name},\n\nacesta este linkul tău personal pentru EV Routeplaner. Deschide-l în browserul mașinii (și pe telefon/calculator pentru configurare):\n${inviteLink(code)}\n\nCod de acces: ${code}\nTe rog să nu dai linkul mai departe.\n\n—\n\nHallo ${name},\n\ndein persönlicher Link zum EV Routeplaner:\n${inviteLink(code)}\n\nZugangscode: ${code}\nBitte nicht weitergeben.`);
async function activateAccess(code, quiet) {
  code = String(code || '').trim().toUpperCase();
  try {
    const me = await whoAmI(code);
    S.access = { code, name: me.name, admin: !!me.admin, state: '' }; save();
    if (!quiet) toast((S.uiLang === 'en' ? 'Access activated: ' : 'Zugang aktiviert: ') + me.name);
    ampRefresh(false); renderAccess();
    if (await restoreIfFresh()) afterRestore(); else syncNow().then(ch => ch.length && onSynced(ch)).catch(() => {});
    return true;
  } catch (e) { toast(e.code === 'blocked' ? 'Dieser Zugang ist gesperrt.' : 'Zugangscode ungültig: ' + e.message); return false; }
}
function renderAccess() {
  const a = S.access || {}, el = $('#accessStatus'); if (!el) return;
  el.innerHTML = a.code
    ? `<b class="${a.state === 'blocked' ? 'bad' : 'ok'}">${a.state === 'blocked' ? 'Gesperrt' : 'Aktiv'}</b> · ${esc(a.name || '')}${a.admin ? ' (Admin)' : ''} · <span class="muted">${esc(a.code)}</span>`
    : '<b class="warn">Kein Zugangscode</b> – Ampwhere-Daten, natürliche Stimme und Abgleich sind aus.';
  $('#adminBox').classList.toggle('hidden', !a.admin);
  $('#bootBox').classList.toggle('hidden', !!a.code);
  if (a.admin) loadCodes();
}
async function loadCodes() {
  try {
    const list = await (await serverFetch('/admin/codes', { cache: 'no-store' })).json();
    const d = t => t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–';
    $('#codeTbl').innerHTML = '<tr><th>Name</th><th>Code</th><th>Angelegt</th><th>Zuletzt aktiv</th><th>Stunden</th><th>Status</th><th></th></tr>' + list.map(c => `<tr>
      <td>${esc(c.name)}${c.admin ? ' <span class="muted">(Admin)</span>' : ''}</td><td><code>${esc(c.code)}</code></td><td>${d(c.created)}</td><td>${d(c.lastUsed)}</td><td>${c.hours || 0}</td>
      <td>${c.active ? '<span class="ok">aktiv</span>' : '<span class="bad">gesperrt</span>'}</td>
      <td style="white-space:nowrap"><button class="btn" data-cmail="${c.code}" data-cname="${esc(c.name)}">Per Mail</button> <button class="btn" data-ccopy="${c.code}">Link kopieren</button>
      ${c.admin ? '' : `<button class="btn" data-cact="${c.code}" data-v="${c.active ? 0 : 1}">${c.active ? 'Sperren' : 'Entsperren'}</button> <button class="btn" data-cdel="${c.code}" data-cname="${esc(c.name)}">✕</button>`}</td></tr>`).join('');
  } catch (e) { $('#codeTbl').innerHTML = `<tr><td class="bad">${esc(e.message)}</td></tr>`; }
}
$('#btnBootstrap').onclick = async () => {
  try {
    const base = await serverUrl();
    const r = await fetch(base + '/admin/bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Robin' }) });
    const j = await r.json();
    if (!r.ok) return toast(r.status === 409 ? 'Es gibt schon einen Admin-Zugang. Bitte den Code dieses Zugangs eintragen.' : (j.error || 'Fehler'));
    await activateAccess(j.code);
    toast('Admin-Zugang eingerichtet. Für deine anderen Geräte: unten bei deinem Namen „Per Mail“.');
  } catch (e) { toast(e.message); }
};
$('#btnAccess').onclick = () => activateAccess($('#inAccess').value).then(ok => { if (ok) $('#inAccess').value = ''; });
$('#btnNewTester').onclick = async () => {
  const name = $('#inNewTester').value.trim(); if (!name) return toast('Bitte einen Namen eingeben');
  try {
    const c = await (await serverFetch('/admin/codes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })).json();
    $('#inNewTester').value = '';
    const box = $('#newInvite'); box.classList.remove('hidden');
    box.innerHTML = `<div class="ok">Zugang für <b>${esc(c.name)}</b> angelegt: <code>${esc(c.code)}</code></div><div class="row mt"><a class="btn primary" href="${inviteMail(c.name, c.code)}">Einladung per Mail</a><button class="btn" data-ccopy="${c.code}">Link kopieren</button></div>`;
    loadCodes();
  } catch (e) { toast(e.message); }
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-ccopy],[data-cmail],[data-cact],[data-cdel]'); if (!b) return;
  if (b.dataset.ccopy) { try { await navigator.clipboard.writeText(inviteLink(b.dataset.ccopy)); toast('Einladungslink kopiert'); } catch { await ask(inviteLink(b.dataset.ccopy), { cancel: tl('Schließen', 'Close') }); } return; }
  if (b.dataset.cmail) { location.href = inviteMail(b.dataset.cname, b.dataset.cmail); return; }
  try {
    if (b.dataset.cdel && !await ask(tl(`Zugang von ${b.dataset.cname} endgültig löschen?`, `Delete access of ${b.dataset.cname} permanently?`), { ok: tl('Löschen', 'Delete') })) return;
    await serverFetch('/admin/codes/' + (b.dataset.cact || b.dataset.cdel), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b.dataset.cdel ? { delete: true } : { active: b.dataset.v === '1' }) });
    loadCodes();
  } catch (er) { toast(er.message); }
});
// Einladungslink …#invite=CODE: Zugang übernehmen und den Code aus der Adresszeile nehmen
(async () => {
  const m = location.hash.match(/^#invite=([A-Za-z0-9-]{8,32})$/); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  await activateAccess(m[1]);
})();
function renderBackup() {
  const el = $('#backupStatus'); if (!el) return;
  const t = backupState.at || S.backupT;
  el.innerHTML = !S.access?.code ? `<b class="warn">${tl('Aus – erst Zugangscode eingeben', 'Off – enter your access code first')}</b>`
    : `<b class="${/^Fehler|fehlgeschlagen/.test(backupState.status || '') ? 'bad' : 'ok'}">${/^Fehler|fehlgeschlagen/.test(backupState.status || '') ? esc(backupState.status).replace(/^Fehler:/, tl('Fehler:', 'Error:')) : tl('Abgleich aktiv', 'Sync on')}</b> · ${t ? tl('zuletzt abgeglichen ', 'last synced ') + new Date(t).toLocaleString(S.uiLang === 'en' ? 'en-GB' : 'de-DE', { dateStyle: 'short', timeStyle: 'short' }) : tl('noch nicht abgeglichen', 'not synced yet')}`;
  $('#myLinkRow').classList.toggle('hidden', !S.access?.code);
}
$('#btnBackupNow').onclick = async () => { try { const ch = await syncNow(); if (ch.length) onSynced(ch); toast(tl('Abgeglichen', 'Synced')); } catch (e) { toast(e.message); } renderBackup(); };
$('#btnBackupRestore').onclick = async e => {
  const b = e.currentTarget;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = tl('Wirklich? Einstellungen hier werden ersetzt', 'Sure? Settings here will be replaced'); b.classList.add('end'); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = tl('Stand vom Server übernehmen', 'Take state from server'); b.classList.remove('end'); } }, 4000); return; }
  try { await backupRestore(); afterRestore(); } catch (er) { toast(er.message); }
};
$('#btnMyLink').onclick = async () => { const l = inviteLink(S.access.code); try { await navigator.clipboard.writeText(l); toast(tl('Persönlicher Link kopiert – gut aufbewahren (z. B. Lesezeichen, Passwort-Manager)', 'Personal link copied – keep it safe (bookmark, password manager)'), 6000); } catch { await ask(l, { cancel: tl('Schließen', 'Close') }); } };
function renderSync() {
  renderBackup();
  serverHealth().then(h => { const el = $('#serverStatus'); if (el) el.innerHTML = '<b>Server:</b> ' + esc(h); });
}
async function ampRefresh(force) {
  try {
    const A = await import('./ampwhere.js'); const r = await A.applyAmpTariffs(force);
    if (r) { renderProvChips(); if ($('#view-settings')?.classList.contains('on') || force) renderSettings(); if (force) toast(r.changed.length ? `Preise aktualisiert: ${r.changed.length} Anbieter` : 'Preise sind aktuell'); }
  } catch (e) { if (force) toast('Ampwhere: ' + e.message); }
}
setTimeout(() => ampRefresh(false), 4000);   // beim Start (höchstens alle 12 h)
function renderSettings() {
  renderSync(); renderAccess();
  officialStatus().then(h => { const el = $('#officialStatus'); if (el) el.innerHTML = h; });
  $('#inKey').value = S.tomtomKey;
  $('#inWarnSpeed').checked = S.warn.speed; $('#inWarnSpeed').onchange = e => { S.warn.speed = e.target.checked; save(); };
  $('#inSpeedTol').value = S.warn.speedTol; $('#inSpeedTol').onchange = e => { S.warn.speedTol = +e.target.value; save(); };
  S.voice = S.voice || { mode: 'cloud', speaker: 'thalia' };
  $('#inVoiceMode').value = S.voice.mode; $('#inVoiceMode').onchange = e => { S.voice.mode = e.target.value; save(); };
  $('#inVoiceSpeaker').innerHTML = VOICES.map(([k, n]) => `<option value="${k}" ${k === S.voice.speaker ? 'selected' : ''}>${n}</option>`).join('');
  $('#inVoiceSpeaker').onchange = e => { S.voice.speaker = e.target.value; save(); };
  $('#btnVoiceTest').onclick = async () => {
    const txt = S.navLang === 'de' ? 'In 300 Metern rechts abbiegen auf die Strada Caracal.' : 'In 300 metres, turn right onto Strada Caracal. Then, at the roundabout, take the second exit.';
    await speakNatural(txt, () => { const u = new SpeechSynthesisUtterance(txt); u.lang = S.navLang === 'de' ? 'de-DE' : 'en-GB'; const v = bestVoice(u.lang); if (v) u.voice = v; speechSynthesis.speak(u); }, 20000);
    $('#voiceInfo').textContent = voiceState.error ? tl('Natürliche Stimme nicht erreichbar (' + voiceState.error + ') – Browser-Stimme verwendet.', 'Natural voice not reachable (' + voiceState.error + ') – using browser voice.') : (S.voice.mode === 'cloud' && S.navLang !== 'de' ? tl('Natürliche Stimme aktiv.', 'Natural voice active.') : tl('Browser-Stimme aktiv', 'Browser voice active') + (S.navLang === 'de' ? tl(' (die natürliche Stimme gibt es nur auf Englisch).', ' (the natural voice is English only).') : '.'));
  };
  $('#inAutoFaster').checked = S.plan.autoFaster !== false; $('#inAutoFaster').onchange = e => { S.plan.autoFaster = e.target.checked; save(); };
  $('#inNavLang').value = S.navLang || 'en'; $('#inNavLang').onchange = e => { S.navLang = e.target.value; save(); toast(S.navLang === 'de' ? 'Ansagen auf Deutsch – gilt ab der nächsten Routenberechnung' : 'Announcements in English – applies from the next route calculation'); };
  $('#inNavGL').checked = S.navMap === 'gl'; $('#inNavGL').onchange = e => { S.navMap = e.target.checked ? 'gl' : 'leaflet'; save(); toast('Wird beim nächsten Laden der Seite aktiv'); };
  $('#inPreheat').checked = S.warn.preheat; $('#inPreheat').onchange = e => { S.warn.preheat = e.target.checked; save(); };
  $('#inRadar').checked = S.warn.radar; $('#inRadar').onchange = e => { S.warn.radar = e.target.checked; save(); if (S.warn.radar) toast(tl('Blitzer-Ansagen nur in: ', 'Speed camera alerts only in: ') + S.warn.radarCountries.join(', ')); };
  $('#inRadarCountries').value = S.warn.radarCountries.join(', '); $('#inRadarCountries').onchange = e => { S.warn.radarCountries = e.target.value.toUpperCase().split(/[,\s]+/).filter(x => /^[A-Z]{2}$/.test(x)); save(); };
  $('#inOcm').value = S.ocmKey || '';
  $('#inObdAuto').checked = S.obd.autoConnect;
  $('#tariffTbl').innerHTML = `<tr><th></th><th>Anbieter</th><th>nutzen</th><th>★</th><th>Preis/kWh</th><th>Währung</th><th>AC/kWh</th><th>Nacht/kWh</th><th>Nacht von</th><th>bis</th><th>Blockier/min</th><th>ab Minute</th><th>Guthaben</th><th>Ampwhere aktuell</th><th>Suchbegriffe</th></tr>` + allProviders().map(p => {
    const s = S.providers[p.id];
    const words = [...(p.custom ? p.match : []), ...(s.extra || [])].join(', ');
    return `<tr data-p="${p.id}"><td><span class="cdot" style="display:inline-block;background:${p.color}"></span></td><td>${esc(p.name)}${p.custom ? ` <button class="btn" style="min-height:30px;padding:0 8px" data-delprov="${p.id}">✕</button>` : ''}</td><td><input type="checkbox" data-k="on" ${s.on ? 'checked' : ''}></td><td><input type="checkbox" data-k="fav" ${s.fav ? 'checked' : ''}></td><td><input type="number" step="0.01" min="0" data-k="price" value="${s.price || 0}"></td><td><select data-k="cur">${CURRENCIES.map(c => `<option ${c === (s.cur || 'EUR') ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td><input type="number" step="0.01" min="0" data-k="ac" value="${s.ac || ''}" placeholder="–"></td><td><input type="number" step="0.01" min="0" data-k="nprice" value="${s.night?.price || ''}" placeholder="–"></td><td><input type="time" data-k="nfrom" value="${s.night?.from || '22:00'}"></td><td><input type="time" data-k="nto" value="${s.night?.to || '07:00'}"></td><td><input type="number" step="0.01" min="0" data-k="block" value="${s.block || 0}"></td><td><input type="number" data-k="from" value="${s.from || 0}"></td><td><input type="number" step="1" min="0" data-k="credit" value="${s.credit || 0}" title="Guthaben auf dem Konto – Anbieter wird dann bevorzugt"></td><td class="small" style="white-space:nowrap">${(() => { const a = S.ampPrices?.[p.id]; const lab = s.src === 'manual' ? `<span class="warn">von Hand</span> <button class="btn" style="min-height:28px;padding:0 6px" data-unlock="${p.id}" title="wieder automatisch">↺</button>` : s.src === 'ampwhere' ? '<span class="ok">automatisch</span>' : ''; return a ? `${a.dc != null ? fmtNum(a.dc, 2) : '–'}${a.ac ? ' · AC ' + fmtNum(a.ac, 2) : ''} ${a.cur}${a.min != null && a.max !== a.min ? ` <span class="muted">(${fmtNum(a.min, 2)}–${fmtNum(a.max, 2)})</span>` : ''}<br>${lab}` : lab; })()}</td><td>${p.id === 'other' ? '' : `<input data-k="words" placeholder="${p.custom ? '' : esc(p.match.join(', '))}" value="${esc(words)}" style="min-width:150px">`}</td></tr>`;
  }).join('');
  $('#tariffTbl').onclick = async e => {
    const u = e.target.closest('[data-unlock]'); if (u) { S.providers[u.dataset.unlock].src = ''; save(); import('./ampwhere.js').then(A => A.applyAmpTariffs(true)).then(() => { renderSettings(); toast('Preis wird wieder automatisch aus Ampwhere übernommen'); }); return; }
    const d = e.target.closest('[data-delprov]'); if (!d) return;
    const id = d.dataset.delprov, p = S.customProviders.find(x => x.id === id);
    if (p && await ask(tl(`Anbieter „${p.name}“ löschen?`, `Delete provider “${p.name}”?`), { ok: tl('Löschen', 'Delete') })) { S.customProviders = S.customProviders.filter(x => x.id !== id); delete S.providers[id]; save(); renderSettings(); renderProvChips(); }
  };
  $('#tariffTbl').onchange = e => {
    const tr = e.target.closest('tr'), k = e.target.dataset.k; if (!tr || !k) return;
    const pid = tr.dataset.p;
    if (k === 'words') {
      const w = e.target.value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
      const cp = S.customProviders.find(x => x.id === pid);
      if (cp) cp.match = w; else S.providers[pid].extra = w;
      save(); toast('Suchbegriffe gespeichert – gilt ab der nächsten Planung'); return;
    }
    const t = S.providers[pid];
    if (k === 'nprice' || k === 'nfrom' || k === 'nto') {
      t.night = t.night || { from: '22:00', to: '07:00' };
      if (k === 'nprice') t.night.price = e.target.value === '' ? 0 : +e.target.value; else t.night[k === 'nfrom' ? 'from' : 'to'] = e.target.value;
      save(); return;
    }
    if (k === 'ac') { t.ac = e.target.value === '' ? 0 : +e.target.value; save(); return; }
    t[k] = e.target.type === 'checkbox' ? e.target.checked : k === 'cur' ? e.target.value : +e.target.value;
    if (k === 'price' || k === 'cur') t.src = 'manual';   // von Hand gesetzt: Automatik lässt diesen Anbieter in Ruhe
    save(); renderProvChips();
  };
  $('#inAmpAuto').checked = !!S.ampAuto; $('#inAmpAuto').onchange = e => { S.ampAuto = e.target.checked; save(); if (S.ampAuto) ampRefresh(true); };
  $('#btnAmpNow').onclick = () => ampRefresh(true);
  $('#ampInfo').textContent = S.ampAt ? tl(`Stand ${new Date(S.ampAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} – typischer Schnellladepreis (Mitte aller Stationen des Anbieters in Rumänien). Ein Preis, den du von Hand änderst, bleibt fest (↺ = wieder automatisch). An der einzelnen Station rechnet die App ohnehin mit deren Live-Preis.`, `As of ${new Date(S.ampAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })} – typical fast-charging price (median of the provider's stations in Romania). A price you change by hand stays fixed (↺ = automatic again). At each station the app uses its live price anyway.`) : tl('Noch nicht abgerufen.', 'Not fetched yet.');
  renderStationPrices();
  $('#inLoss').value = S.lossPct; $('#inLoss').onchange = e => { S.lossPct = +e.target.value; save(); };
  $('#inHome').value = S.homePrice; $('#inHome').onchange = e => { S.homePrice = +e.target.value; save(); };
  $('#selHomeCur').value = S.homeCur; $('#selHomeCur').onchange = e => { S.homeCur = e.target.value; save(); };
  $('#selCur').value = S.currency; $('#selCur').onchange = e => { S.currency = e.target.value; save(); toast(tl('Anzeigewährung: ', 'Display currency: ') + S.currency + tl(' – Route neu berechnen, damit die Kosten umgerechnet werden', ' – recalculate the route to convert the costs')); };
  $('#inFx').value = (+S.fx.RON).toFixed(4); $('#inFx').onchange = e => { S.fx = { RON: Math.round(+e.target.value * 1e4) / 1e4, t: Date.now(), manual: true }; save(); renderSettings(); };
  $('#fxInfo').innerHTML = (S.fx.date && !S.fx.manual ? `${S.fx.src === 'BNR' ? 'BNR-Tageskurs' : 'EZB-Kurs'} vom ${new Date(S.fx.date).toLocaleDateString('de-DE')} · täglich automatisch` : S.fx.manual ? 'von Hand eingetragen – wird beim nächsten BNR-Kurs ersetzt' : 'Standardwert')
    + ' <button class="btn small" id="btnFxNow" style="margin:4px 0 0">Jetzt holen</button>';
  $('#btnFxNow').onclick = async () => { await refreshFx(true); renderSettings(); toast(`1 EUR = ${(+S.fx.RON).toFixed(4)} RON (${S.fx.src || '–'})`); };
  $('#vehTitle').textContent = tl('Fahrzeug: ', 'Vehicle: ') + S.vehicle.name;
  $('#vehForm').innerHTML = VEH.map(([k, l]) => `<div><label>${l}</label><input type="number" step="any" data-v="${k}" value="${S.vehicle[k]}"></div>`).join('');
  $('#vehForm').onchange = e => { const k = e.target.dataset.v; if (k) { S.vehicle[k] = +e.target.value; save(); } };
  $('#inCurve').value = S.vehicle.curve.map(([s, k]) => `${s}:${k}`).join(', ');
  $('#inCurve').onchange = e => {
    const c = e.target.value.split(',').map(x => x.split(':').map(Number)).filter(x => x.length === 2 && x.every(Number.isFinite)).sort((a, b) => a[0] - b[0]);
    if (c.length >= 2) { S.vehicle.curve = c; save(); toast('Ladekurve gespeichert'); } else toast('Format: 10:400, 50:300, 80:150');
  };
  $('#inUseFactor').checked = S.useFactor; $('#inUseFactor').onchange = e => { S.useFactor = e.target.checked; save(); };
  const c = TT.todayCounts();
  $('#countTbl').innerHTML = '<tr><th>Dienst</th><th>Abfragen heute</th></tr>' + (Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">noch keine</td></tr>');
  $('#news').innerHTML = NEWS.map(([v, l]) => `<b>v${v}</b><ul>${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('');
  renderObdLive();
}
function renderStationPrices() {
  const list = Object.entries(S.stationPrices || {});
  $('#stationPriceList').innerHTML = list.map(([k, v]) => `<div class="item"><span class="cdot" style="background:#3e6ae1"></span><div><b>${esc(v.name || k)}</b><div class="small muted">${fmtNum(v.price, 2)} ${v.cur}/kWh${v.ac ? ' · AC ' + fmtNum(v.ac, 2) : ''}${v.night?.price ? ` · Nacht ${fmtNum(v.night.price, 2)} (${v.night.from}–${v.night.to})` : ''}${v.note ? ' · ' + esc(v.note) : ''} · Stand ${new Date(v.updated || Date.now()).toLocaleDateString('de-DE')}</div></div><button class="btn" data-delsp="${k}">✕</button></div>`).join('') || '<div class="small muted">Noch keine eigenen Stationspreise.</div>';
  $('#stationPriceList').querySelectorAll('[data-delsp]').forEach(b => b.onclick = () => { delete S.stationPrices[b.dataset.delsp]; save(); renderStationPrices(); });
}
// Preis-Editor für eine Station (im Fahrplan)
function priceEditor(c, i) {
  const k = stationKey(c), v = S.stationPrices[k] || {}, pr = priceFor(c);
  return `<div class="priceEd hidden" id="pe${i}">
    <div class="grid3">
      <div><label>Preis/kWh</label><input type="number" step="0.01" data-pe="price" value="${v.price || pr.price || ''}"></div>
      <div><label>Währung</label><select data-pe="cur">${CURRENCIES.map(x => `<option ${x === (v.cur || pr.cur) ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div><label>AC/kWh (optional)</label><input type="number" step="0.01" data-pe="ac" value="${v.ac || ''}"></div>
      <div><label>Nacht/kWh (optional)</label><input type="number" step="0.01" data-pe="nprice" value="${v.night?.price || ''}"></div>
      <div><label>Nacht von</label><input type="time" data-pe="nfrom" value="${v.night?.from || '22:00'}"></div>
      <div><label>bis</label><input type="time" data-pe="nto" value="${v.night?.to || '07:00'}"></div>
    </div>
    <div class="row mt"><button class="btn primary" data-pesave="${i}">Für diese Station speichern</button>${S.stationPrices[k] ? `<button class="btn" data-pedel="${i}">Eigenen Preis löschen</button>` : ''}</div>
  </div>`;
}
$('#btnAddProv').onclick = () => {
  const name = $('#newProvName').value.trim(); if (!name) return toast('Name eintragen.');
  const words = ($('#newProvWords').value || name).split(',');
  addProvider(name, words, $('#newProvColor').value);
  $('#newProvName').value = ''; $('#newProvWords').value = '';
  renderSettings(); renderProvChips(); toast(tl(`„${name}“ hinzugefügt`, `“${name}” added`));
};
$('#btnKeySave').onclick = async () => {
  const k = $('#inKey').value.trim(); if (!k) return;
  $('#keyStatus').textContent = 'Teste …';
  try {
    if (await TT.testKey(k)) { S.tomtomKey = k; save(); $('#keyStatus').innerHTML = '<span class="ok">✓ Schlüssel funktioniert. Karte, Verkehr und Belegung kommen jetzt von TomTom.</span>'; refreshTiles(); keyHint(); }
    else $('#keyStatus').innerHTML = '<span class="bad">✗ TomTom lehnt den Schlüssel ab.</span>';
  } catch (e) { $('#keyStatus').innerHTML = `<span class="bad">✗ ${esc(e.message)}</span>`; }
};
$('#btnOcmSave').onclick = async () => {
  const k = $('#inOcm').value.trim(); if (!k) return;
  $('#ocmStatus').textContent = 'Teste …';
  try { const r = await TT.testOCM(k); if (r.ok) { S.ocmKey = k; save(); $('#ocmStatus').innerHTML = `<span class="ok">✓ Open Charge Map antwortet (${esc(r.msg)}). Wird ab der nächsten Planung mitgenutzt.</span>`; } else $('#ocmStatus').innerHTML = `<span class="bad">✗ ${esc(r.msg)}</span>`; }
  catch (e) { $('#ocmStatus').innerHTML = `<span class="bad">✗ ${esc(e.message)}</span>`; }
};
$('#btnOcmDel').onclick = () => { S.ocmKey = ''; save(); $('#inOcm').value = ''; $('#ocmStatus').textContent = 'entfernt'; };
$('#btnKeyDel').onclick = () => { S.tomtomKey = ''; save(); $('#inKey').value = ''; refreshTiles(); keyHint(); };
$('#btnObdConnect').onclick = () => obd.connect(true);
obd.addEventListener('status', () => updateCarInfo());
obd.addEventListener('disconnected', () => updateCarInfo());
$('#btnObdDisconnect').onclick = () => obd.disconnect();
$('#inObdAuto').onchange = e => { S.obd.autoConnect = e.target.checked; save(); };
$('#btnVehReset').onclick = () => { S.vehicle = structuredClone(DEFAULTS.vehicle); save(); renderSettings(); };
$('#btnDiag').onclick = async () => {
  if (!TT.hasKey()) return toast('Erst den TomTom-Schlüssel eintragen.');
  $('#checkOut').innerHTML = 'Teste die Ladesuche bei Pitești …';
  const l = await TT.diagnose();
  $('#checkOut').innerHTML = l.map(x => `<div style="padding:4px 0;border-bottom:1px solid var(--line)">${esc(x)}</div>`).join('');
};
$('#btnCheck').onclick = async () => {
  const out = $('#checkOut'); out.innerHTML = 'Prüfe …';
  const tests = [
    ['TomTom', async () => TT.hasKey() ? (await TT.testKey(S.tomtomKey) ? 'ok' : 'Schlüssel abgelehnt') : 'kein Schlüssel'],
    ['Open-Meteo (Wetter)', async () => (await TT.temperatureAt({ lat: 44.43, lon: 26.1 })) ? 'ok' : 'keine Antwort'],
    ['Photon (Adresssuche ohne TomTom)', async () => (await fetch('https://photon.komoot.io/api/?q=Sibiu&limit=1')).ok ? 'ok' : 'Fehler'],
    ['OSRM (Routen ohne TomTom)', async () => (await fetch('https://router.project-osrm.org/route/v1/driving/26.1,44.43;24.15,45.79?overview=false')).ok ? 'ok' : 'Fehler'],
    ['OBD-Adapter', async () => obd.connected ? 'verbunden' : (obd.supported ? 'nicht verbunden' : 'Bluetooth fehlt')],
    ['Eigener Server + Zugang', async () => { const r = await serverFetch('/me'); if (!r.ok) return 'Fehler ' + r.status; const j = await r.json(); return `ok (${j.name}${j.admin ? ', Admin' : ''})`; }],
    ['Ampwhere (Live-Belegung RO)', async () => { const A = await import('./ampwhere.js'); const n = (await A.ampNear({ lat: 44.32, lon: 23.80 }, 10, 50)).length; return n ? `ok (${n} Schnelllader um Craiova)` : 'keine Daten'; }],
    ['Open Charge Map', async () => TT.hasOCM() ? ((await TT.testOCM(S.ocmKey)).ok ? 'ok' : 'Schlüssel abgelehnt') : 'kein Schlüssel'],
    ['Natürliche Stimme', async () => { const r = await serverFetch('/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Test', speaker: S.voice?.speaker || 'thalia' }) }); return r.ok ? 'ok' : 'Fehler ' + r.status; }],
    ['OBD still wiederverbinden', async () => { if (!navigator.bluetooth?.getDevices) return 'nicht möglich in diesem Browser – zum Verbinden immer einmal tippen'; const l = await navigator.bluetooth.getDevices(); return l.length ? `ok (bekannt: ${l.map(d => d.name || '?').join(', ')})` : 'möglich, aber noch kein Adapter gemerkt – einmal per Tipp verbinden'; }],
    ['BNR-Kurs', async () => { const f = await refreshFx(true); return f?.src === 'BNR' ? `ok: 1 EUR = ${(+f.RON).toFixed(4)} RON (${f.date})` : 'nicht erreichbar, EZB-Kurs genutzt'; }],
  ];
  const lines = [];
  for (const [n, f] of tests) { let r; try { r = await f(); } catch (e) { r = e.message; } lines.push(`<div>${/^ok|verbunden$/.test(r) ? '✓' : '•'} <b>${n}</b>: ${esc(r)}</div>`); out.innerHTML = lines.join(''); }
};
$('#btnExport').onclick = () => {
  const data = { ...S, tomtomKey: undefined };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `g6-routenplaner-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#inImport').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const d = JSON.parse(await f.text()); for (const k of ['trips', 'charges', 'favorites', 'providers', 'vehicle', 'plan']) if (d[k]) S[k] = d[k]; save(); toast('Daten geladen'); renderSettings(); }
  catch { toast('Datei nicht lesbar'); }
};
// ---- Übertragung auf anderes Gerät ----
let xferLink = '';
$('#btnXfer').onclick = async () => {
  xferLink = await makeLink($('#inXferKeys').checked);
  const o = $('#xferOut'); o.value = xferLink; o.classList.remove('hidden');
  $('#xferHint').classList.toggle('hidden', !$('#inXferKeys').checked);
  ['#btnXferMail', '#btnXferCopy'].forEach(s => $(s).classList.remove('hidden'));
  if (navigator.share) $('#btnXferShare').classList.remove('hidden');
};
$('#btnXferShare').onclick = () => navigator.share({ title: 'EV Routeplaner – Einstellungen', url: xferLink }).catch(() => {});
$('#btnXferMail').onclick = () => { location.href = 'mailto:?subject=' + encodeURIComponent('EV Routeplaner – Einstellungen') + '&body=' + encodeURIComponent('Im Browser des Autos öffnen:\n\n' + xferLink); };
$('#btnXferCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(xferLink); toast('Link kopiert'); }
  catch { const o = $('#xferOut'); o.select(); document.execCommand('copy'); toast('Link kopiert'); }
};
function keyHint() { $('#keyHint').classList.toggle('hidden', TT.hasKey()); }

// ---------------- Start ----------------
export const nav = new Nav(app);
// Schnellstart aus „Unterwegs“: Ziel antippen → ab aktuellem Standort planen → Navigation starten
app.quickGo = async f => {
  setStart(null); app.vias = (f.vias || []).filter(Boolean); renderVias();
  setDest({ name: f.name, lat: f.lat, lon: f.lon, addr: f.addr, ...(f.parking ? { parking: true } : {}) });
  app.routes = []; app.plans = [];
  await plan();
  if (!app.plans[app.sel]) {
    const m = ($('#planStatus').textContent || 'Keine Route gefunden').replace(/^Fehler: /, '');
    throw new Error(/Akku/.test(m) ? 'Akkustand fehlt – oben „OBD verbinden“ oder unter „Planen“ eintragen.' : m);
  }
  await nav.start(); showView('nav');
};
export const stats = new Stats();
{ const q = new URLSearchParams(location.search).get('beta'); if (q === '1') { S.navMap = 'gl'; save(); } else if (q === '0') { S.navMap = 'leaflet'; save(); } }
// ab 0.8.3 ist die drehbare Karte Standard – einmalig auch für bestehende Einstellungen
if (!S.glDefault) { S.glDefault = true; if (new URLSearchParams(location.search).get('beta') !== '0') S.navMap = 'gl'; save(); }
$('#ver').textContent = 'v' + VERSION + (S.navMap !== 'gl' ? ' · flache Karte' : '');
S.favorites.forEach(f => { if (!f.kind) f.kind = 'fav'; if (!f.addr) f.addr = ''; });
renderProvChips(); fillLists(); keyHint(); updateCarInfo(); refreshFx(); renderOptSum(); setInterval(() => refreshFx(), 3 * 3600000);
// Sprache der Oberfläche
function setUiLang(l) { S.uiLang = l; save(); fillLists(); renderOptSum(); updateCarInfo(); applyLang(document.body); $('#btnLang').textContent = l === 'en' ? 'DE' : 'EN'; $('#inUiLang').value = l; }
$('#btnLang').onclick = () => setUiLang(S.uiLang === 'en' ? 'de' : 'en');
$('#inUiLang').onchange = e => setUiLang(e.target.value);
$('#inTheme').value = S.theme || 'auto';
$('#inTheme').onchange = e => { S.theme = e.target.value; save(); applyUiTheme(); };
setUiLang(S.uiLang || 'de');
// Navigation fortsetzen, wenn die Seite während einer Fahrt neu geladen wurde (Auto aus/an, Browser neu)
setTimeout(async () => {
  const { readResume, loadResumePlan } = await import('./nav.js'); const r = readResume(); if (!r || !r.dest) return;
  toast(S.uiLang === 'en' ? 'Resuming navigation …' : 'Navigation wird fortgesetzt …');
  // gespeicherte Route da → sofort weiter, ganz ohne Internet (Funkloch, Browser neu gestartet)
  const rp = loadResumePlan();
  if (rp && rp.dest && Math.abs(rp.dest.lat - r.dest.lat) < 1e-5 && Math.abs(rp.dest.lon - r.dest.lon) < 1e-5) {
    try {
      setStart(null); app.vias = (rp.vias || []).filter(Boolean); renderVias(); setDest(rp.dest);
      // Diagramm-Werte nicht gespeichert (groß) – aus der Route neu rechnen, geht ohne Netz
      const P = await import('./planner.js');
      rp.plan.cum = P.cumulative(rp.plan.rt, rp.lastOpt?.tempC ?? app.tempC ?? 15, rp.plan.factor ?? 1);
      app.routes = [rp.plan.rt]; app.plans = [rp.plan]; app.fixed = [[]]; app.sel = 0; app.avoid = new Set();
      app.startSoc = rp.startSoc ?? r.soc; if (rp.lastOpt) app.lastOpt = rp.lastOpt;
      if (!$('#inSoc').value) $('#inSoc').value = Math.round(obd.freshSoc ?? r.soc ?? 0) || '';
      try { renderAll(); } catch (e) { console.warn(e); }
      await nav.start(); showView('nav');
      toast(tl('Navigation fortgesetzt (gespeicherte Route)', 'Navigation resumed (saved route)'));
      return;
    } catch (e) { console.error(e); }
  }
  for (let i = 0; i < 16 && obd.freshSoc == null; i++) await new Promise(res => setTimeout(res, 500));   // kurz auf OBD warten
  if (!$('#inSoc').value) $('#inSoc').value = Math.round(obd.freshSoc ?? r.soc ?? 0) || '';
  try { app.vias = (r.vias || []).filter(Boolean); await app.quickGo({ ...r.dest, vias: app.vias }); } catch (e) { toast(e.message); }
}, 2500);
// Abgleich zwischen den Geräten (der frühere Geräte-Abgleich ist darin aufgegangen)
const afterRestore = () => { try { sessionStorage.setItem('g6rp.restored', '1'); } catch {} location.reload(); };
// Anzeige nach übernommenen Änderungen auffrischen – ohne Neuladen, auch während der Navigation
function onSynced(ch) {
  try {
    if (ch.includes('uiLang')) setUiLang(S.uiLang || 'de');
    renderProvChips(); fillLists(); keyHint(); renderSettings(); renderVignettes();
    if ($('#view-stats').classList.contains('on')) stats.render();
    if (ch.includes('theme')) applyUiTheme();
  } catch (e) { console.warn(e); }
}
startBackup(onSynced);
// Ein noch offener Tab mit einer älteren App-Fassung schreibt seinen alten Stand in den gemeinsamen Speicher:
// erkennen (Einträge ohne Kennung), eigenen Stand zurückschreiben und darauf hinweisen
window.addEventListener('storage', e => {
  if (e.key !== 'g6rp.v1' || !e.newValue) return;
  try {
    const d = JSON.parse(e.newValue);
    const old = !('deleted' in d) || (d.trips || []).some(x => !x.id) || (d.charges || []).some(x => !x.id);
    if (old) { save(); toast(tl('Ein älterer Tab des Routenplaners ist noch offen – bitte schließen, er überschreibt sonst Daten.', 'An older tab of the route planner is still open – please close it, otherwise it overwrites data.'), 9000); }
  } catch {}
});
// Kartenbibliothek für „Unterwegs“ schon im Hintergrund laden – dann startet die Navigation ohne Wartezeit
setTimeout(() => { if (S.navMap === 'gl' && S.tomtomKey) import('./navmap.js').then(m => m.loadMapLibre()).catch(() => {}); }, 2500);
try { if (sessionStorage.getItem('g6rp.restored')) { sessionStorage.removeItem('g6rp.restored'); setTimeout(() => toast(tl('Deine Daten wurden aus der Sicherung übernommen (neuester Stand).', 'Your data was loaded from the backup (latest version).'), 6000), 800); } } catch {}
checkImport((msg, ok) => { toast(msg); if (ok) { syncNow().catch(() => {}); renderProvChips(); fillLists(); keyHint(); renderSettings(); $('#ver').textContent = 'v' + VERSION + (S.navMap !== 'gl' ? ' · flache Karte' : ''); } });
window.addEventListener('hashchange', () => checkImport((msg, ok) => { toast(msg); if (ok) location.reload(); }));
gpsOnce().then(drawMarkers);
// OBD: bekannten Adapter still verbinden und dranbleiben, solange die App sichtbar ist
// (Adapter wacht erst mit der Zündung auf; nach Radio/CarPlay kommt die App aus dem Hintergrund zurück)
if (S.obd.autoConnect && obd.supported) {
  let tries = 0, timer = null;
  const tryObd = async () => {
    clearTimeout(timer); timer = null;
    if (obd.connected || obd.attaching || obd.reconnecting || obd.userOff || !S.obd.autoConnect) return;
    if (document.visibilityState !== 'visible') return;
    const ok = await obd.connect(false);
    if (!ok) timer = setTimeout(tryObd, ++tries < 12 ? 15000 : 30000);
  };
  tryObd();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !obd.connected) { tries = 0; setTimeout(tryObd, 1500); } });
  obd.addEventListener('disconnected', () => { tries = 0; timer = timer || setTimeout(tryObd, 8000); });
}
// Verbindungsprotokoll dieses Geräts in den Abgleich geben (so kann es am Mac ausgewertet werden)
const DEV_ID = (() => { try { let id = localStorage.getItem('g6rp.devId'); if (!id) { id = Math.random().toString(36).slice(2, 8); localStorage.setItem('g6rp.devId', id); } return id; } catch { return 'x'; } })();
obd.log('version', 'v' + VERSION);
let diagDirty = false;
const pushDiag = () => {
  if (!diagDirty) return; diagDirty = false;
  S.diag = { ...(S.diag || {}), [DEV_ID]: { ua: /Linux x86_64|X11/.test(navigator.userAgent) ? 'Auto' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Gerät', at: Date.now(), log: obd.diag.slice(-450) } };
  save();
};
obd.addEventListener('diag', () => { renderObdDiag(); diagDirty = true; });
setInterval(pushDiag, 60000); addEventListener('pagehide', pushDiag); document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && pushDiag());
function renderObdDiag() {
  const el = $('#obdDiag'); if (!el || el.closest('details')?.open === false) return;
  el.textContent = obd.diag.slice(-80).reverse().map(e => `${new Date(e.t).toLocaleString(S.uiLang === 'en' ? 'en-GB' : 'de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}  ${e.c ? '●' : '○'} ${e.ev}${e.i ? ': ' + e.i : ''}`).join('\n');
}
$('#obdDiagBox')?.addEventListener('toggle', renderObdDiag);
$('#btnObdDiagCopy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#obdDiag').textContent); toast(tl('Protokoll kopiert', 'Log copied')); } catch { toast(tl('Kopieren nicht möglich', 'Copy not possible')); } });
// Bildschirm wach halten, solange die App offen ist
async function keepAwake() { try { await navigator.wakeLock?.request('screen'); } catch {} }
keepAwake(); document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && keepAwake());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
