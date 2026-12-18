"""Check the upstream list against the reviewed release catalog without downloading audio."""
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.request

source = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json'
base = Path(__file__).resolve().parents[1] / 'internal' / 'app'
if len(sys.argv) > 1:
    data = Path(sys.argv[1]).read_bytes()
else:
    with urllib.request.urlopen(source, timeout=15) as response:
        data = response.read(8 * 1024 * 1024 + 1)
if len(data) > 8 * 1024 * 1024:
    raise SystemExit('oversize catalog')
ids = {}
for group in json.loads(data)['sources']:
    for storage in group['tracksStorages']:
        bucket = re.fullmatch(r'raw\.githubusercontent\.com/fcensor-data/(FkCensorData_\d\d)/refs/heads/main/tracks/%%', storage['urlTemplate'])
        if not bucket:
            raise SystemExit('unreviewed audio location')
        for entry in storage['trackIds']:
            key = str(entry['id'] if isinstance(entry, dict) else entry)
            if key in ids or not re.fullmatch('[1-9][0-9]{3,15}', key):
                raise SystemExit('duplicate or malformed ID')
            ids[key] = bucket[1]
exact = json.loads((base/'spotify_candidate_manifest.json').read_bytes())['entries']
meta = json.loads((base/'spotify_metadata.json').read_bytes())
routes = {r['yandexId']: r['bucket'] for r in exact}
routes.update({r['id']: r['bucket'] for r in meta})
for key, bucket in re.findall(r'"(\d+)":\s*\{[^\n]*?fcensor-data/(FkCensorData_\d\d)/', (base/'spotify_prepare.go').read_text('utf8')):
    routes[key] = bucket
if len(routes) != len(exact)+len(meta)+6:
    raise SystemExit('conflicting routes')
moved = sorted(k for k, v in routes.items() if ids.get(k) != v)
print('Upstream',len(ids),'reviewed',len(routes),'unassigned',len(ids.keys()-routes.keys()),'removed/moved',len(moved))
if moved or hashlib.sha256(data).hexdigest() != 'ccb88945f56c5ffc39ac7bf3cc3008494b73b5459f3e46e9f6a75e7a6f52e7c9':
    print('Removed/moved',moved,'unassigned',sorted(ids.keys()-routes.keys()))
    raise SystemExit('Catalog changed. Review mappings and audio hashes before release.')
