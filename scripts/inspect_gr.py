# Einmalig: Aufbau der griechischen Ladedaten ansehen (schreibt eine kleine Probe ins Repo)
import io, json, os, zipfile, urllib.request
os.makedirs('data', exist_ok=True)
URLS = {
  'static': 'https://electrokinisi.yme.gov.gr/public/static_files/GR.IDRO.static.data.latest.json.zip',
  'dynamic': 'https://electrokinisi.yme.gov.gr/public/static_files/GR.IDRO.dynamic.data.latest.json.zip',
}
def shrink(o, depth=0):
    if depth > 7: return '…'
    if isinstance(o, dict): return {k: shrink(v, depth + 1) for k, v in list(o.items())[:40]}
    if isinstance(o, list): return [shrink(x, depth + 1) for x in o[:2]] + ([f'… {len(o)} Einträge'] if len(o) > 2 else [])
    if isinstance(o, str) and len(o) > 120: return o[:120] + '…'
    return o
out = {}
for k, u in URLS.items():
    req = urllib.request.Request(u, headers={'User-Agent': 'g6-routenplaner (private, non-commercial)'})
    data = urllib.request.urlopen(req, timeout=120).read()
    z = zipfile.ZipFile(io.BytesIO(data))
    out[k] = {'files': z.namelist(), 'bytes': len(data)}
    name = z.namelist()[0]
    j = json.loads(z.read(name).decode('utf-8-sig'))
    out[k]['sample'] = shrink(j)
json.dump(out, open('data/gr-structure.json', 'w'), ensure_ascii=False, indent=1)
print(json.dumps(out, ensure_ascii=False)[:3000])
