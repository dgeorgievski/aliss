#!/usr/bin/env python3
"""Fresh synthetic-only upload checks; writes only ignored local artifacts."""
import hashlib
import json
from pathlib import Path
import uuid

import generate

root = Path(__file__).resolve().parents[2] / '.local' / 'upload-checks'
root.mkdir(parents=True, exist_ok=True)
manifest = {}
for name in ('journey', 'invalid', 'mixed', 'duplicate', 'conflict', 'concurrent', 'retry', 'limits', 'fault'):
    generate.BASE = '2.25.' + str(uuid.uuid4().int)
    files = []
    for index in (1, 2):
        data = generate.dicom(1, index)
        path = root / f'{name}-{index}.dcm'
        path.write_bytes(data)
        files.append({'file': path.name, 'sha256': hashlib.sha256(data).hexdigest(),
                      'instanceUid': f'{generate.BASE}.1.1.{index}'})
    manifest[name] = {'studyUid': f'{generate.BASE}.1', 'seriesUid': f'{generate.BASE}.1.1', 'files': files}
    if name == 'journey':
        changed = bytearray(generate.dicom(1, 1))
        changed[-2] ^= 1
        (root / 'journey-conflicting.dcm').write_bytes(changed)
        (root / 'journey-extra.dcm').write_bytes(generate.dicom(1, 3))
(root / 'invalid.bin').write_bytes(b'Not a DICOM file')
(root / 'manifest.json').write_text(json.dumps({'provenance': 'Fresh mathematical phantoms from scripts/imaging/generate.py; no patient source.', 'studies': manifest}, indent=2) + '\n')
print('Prepared fresh synthetic upload checks with local provenance and checksums.')
