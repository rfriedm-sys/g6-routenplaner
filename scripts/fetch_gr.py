# Täglicher Import: offizielle griechische Ladedaten (Ministerium, AFIR/OCPI) → kompakte Preisliste für die App
import io, json, os, zipfile, urllib.request, datetime
BASE = 'https://electrokinisi.yme.gov.gr/public/static_files/'
def load(name):
    req = urllib.request.Request(BASE + name, headers={'User-Agent': 'g6-routenplaner (private, non-commercial)'})
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(req, timeout=180).read()))
    return json.loads(z.read(z.namelist()[0]).decode('utf-8-sig'))

static = {l['id']: l for l in load('GR.IDRO.static.data.latest.json.zip').get('Locations', [])}
dynamic = {l['id']: l for l in load('GR.IDRO.dynamic.data.latest.json.zip').get('Locations', [])}

def f(x):
    try: return float(str(x).replace(',', '.'))
    except Exception: return None

out = []
for lid, s in static.items():
    if s.get('publish') is False: continue
    try:
        la, lo = float(s['coordinates']['latitude']), float(s['coordinates']['longitude'])
    except Exception:
        continue
    conn_power, conn_dc = {}, {}
    for e in s.get('evses', []):
        for c in e.get('connectors', []):
            kw = (c.get('max_electric_power') or 0) / 1000
            conn_power[c['id']] = kw
            conn_dc[c['id']] = str(c.get('power_type', '')).upper() == 'DC'
    d = dynamic.get(lid, {})
    best = {'dc': None, 'ac': None}; extra = {'time': None, 'flat': None}; avail = total = 0
    for e in d.get('evses', []):
        total += 1
        if e.get('status') == 'AVAILABLE': avail += 1
        for c in e.get('connectors', []):
            dc = conn_dc.get(c.get('id'), conn_power.get(c.get('id'), 0) > 43)
            for t in c.get('_openapiTariffs', []) or []:
                if t.get('currency', 'EUR') != 'EUR': continue
                for el in t.get('elements', []) or []:
                    for pc in el.get('price_components', []) or []:
                        p = f(pc.get('price')); vat = f(pc.get('vat')) or 0
                        if p is None: continue
                        gross = round(p * (1 + vat / 100), 4)
                        typ = pc.get('type')
                        if typ == 'ENERGY' and 0 < gross < 2:
                            k = 'dc' if dc else 'ac'
                            best[k] = gross if best[k] is None else min(best[k], gross)
                        elif typ == 'TIME' and gross > 0:
                            extra['time'] = gross if extra['time'] is None else min(extra['time'], gross)
                        elif typ == 'FLAT' and gross > 0:
                            extra['flat'] = gross if extra['flat'] is None else min(extra['flat'], gross)
    if best['dc'] is None and best['ac'] is None: continue
    kw = max(conn_power.values() or [0])
    row = {'id': lid, 'n': s.get('name', '').strip(), 'op': (s.get('operator') or {}).get('name', ''),
           'la': round(la, 6), 'lo': round(lo, 6), 'kw': round(kw), 'dc': any(conn_dc.values()),
           'a': s.get('address', '').strip(), 'c': s.get('city', '').strip()}
    if best['dc'] is not None: row['pd'] = best['dc']
    if best['ac'] is not None: row['pa'] = best['ac']
    if extra['time']: row['pt'] = extra['time']       # €/h
    if extra['flat']: row['pf'] = extra['flat']       # € je Ladevorgang
    row['av'], row['tot'] = avail, total
    out.append(row)

os.makedirs('data', exist_ok=True)
meta = {'source': 'Ministerium für Infrastruktur und Verkehr Griechenland (electrokinisi.yme.gov.gr), AFIR-Daten',
        'country': 'GR', 'currency': 'EUR', 'vat': 'Preise inkl. MwSt.', 'updated': datetime.datetime.utcnow().isoformat(timespec='minutes') + 'Z',
        'count': len(out)}
json.dump({'meta': meta, 'stations': out}, open('data/prices-gr.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(json.dumps(meta, ensure_ascii=False))
