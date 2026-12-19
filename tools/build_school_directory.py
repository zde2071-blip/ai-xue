"""Build a small offline directory from the CC0 ROR release (build-only dependency: ijson)."""
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

import ijson

# https://doi.org/10.5281/zenodo.24378467
SOURCE = 'v2.16-2026-11-19-ror-data.json'
SHA256 = '40bdfe53bcf8c5216ce9f1af35ab07b4851aa6083738654ac6c570834f98136b'
OUTPUT = Path(__file__).resolve().parents[1] / 'data' / 'universities.json.gz'


def record(org):
    if org['status'] != 'active' or 'education' not in org['types']:
        return None
    slug = org['id'].removeprefix('https://ror.org/')
    if not re.fullmatch(r'0[a-z0-9]{8}', slug):
        raise ValueError('Unexpected ROR identifier')
    name = next(n['value'] for n in org['names'] if 'ror_display' in n['types'])
    labels = sorted({n['value'] for n in org['names'] if n['value'] != name})
    location = org['locations'][0]['geonames_details']
    # The runtime additionally checks scheme, registered domain and public destination.
    sites = [link['value'] for link in org['links'] if link['type'] == 'website']
    return [slug, name, location['country_code'], location['name'], org['domains'], sites, labels]


def main(archive):
    with open(archive, 'rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != SHA256:
            raise ValueError('Check the ROR release and checksum')
    with ZipFile(archive) as z, z.open(SOURCE) as source:
        rows = sorted(row for org in ijson.items(source, 'item') if (row := record(org)))
    with gzip.GzipFile(filename=str(OUTPUT), mode='wb', mtime=0) as target:
        for row in rows:
            target.write((json.dumps(row, ensure_ascii=False, separators=(',', ':')) + '\n').encode())
    print(len(rows), 'active education organizations')


if __name__ == '__main__':
    main(sys.argv[1])
