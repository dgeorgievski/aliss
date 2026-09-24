#!/usr/bin/env python3
"""Deterministic synthetic-only Explicit VR LE DICOM phantom, no dependencies."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / 'fixtures/xray/synthetic/manifest.json'
TRANSFER = '1.2.840.10008.1.2.1'
SOP = '1.2.840.10008.5.1.4.1.1.1'  # Computed Radiography Image Storage
BASE = '1.2.826.0.1.3680043.10.543.18'

def element(group, tag, vr, value):
    if vr == 'US':
        value = struct.pack('<H', value)
    elif vr == 'UL':
        value = struct.pack('<I', value)
    elif isinstance(value, str):
        value = value.encode('ascii')
    if len(value) % 2:
        value += b'\0' if vr in ('UI', 'OB', 'OW') else b' '
    prefix = struct.pack('<HH', group, tag) + vr.encode('ascii')
    return prefix + (b'\0\0' + struct.pack('<I', len(value)) if vr in ('OB', 'OW', 'SQ', 'UN', 'UT') else struct.pack('<H', len(value))) + value

def dicom(clinic, instance):
    study, series = f'{BASE}.{clinic}', f'{BASE}.{clinic}.1'
    uid = f'{series}.{instance}'
    meta = b''.join(element(2, t, vr, val) for t, vr, val in [
        (1, 'OB', b'\0\1'), (2, 'UI', SOP), (3, 'UI', uid),
        (0x10, 'UI', TRANSFER), (0x12, 'UI', f'{BASE}.99'), (0x13, 'SH', 'ALISS_SYNTH_1')])
    pixels = bytearray()
    for y in range(256):
        for x in range(256):
            # Geometric calibration phantom only: asymmetric rectangles, circles, ramp.
            radius = math.isqrt((x - 128) ** 2 + (y - 128) ** 2)
            val = 300 + x * 5 + (900 if 35 < radius < 80 else 0)
            if 25 < x < 60 and 25 < y < 90:
                val = 3600
            if 175 < x < 225 and 170 < y < 220:
                val = 700 + instance * 400 + clinic * 100
            pixels.extend(struct.pack('<H', val))
    tags = [
        (8, 0x8, 'CS', 'DERIVED\\SECONDARY'), (8, 0x16, 'UI', SOP), (8, 0x18, 'UI', uid),
        (8, 0x20, 'DA', '20260101'), (8, 0x30, 'TM', '120000'), (8, 0x50, 'SH', ''),
        (8, 0x60, 'CS', 'CR'), (8, 0x70, 'LO', 'ALISS SYNTHETIC'), (8, 0x90, 'PN', ''),
        (8, 0x1030, 'LO', 'SYNTHETIC GEOMETRIC PHANTOM'), (8, 0x103E, 'LO', 'SYNTHETIC CR'),
        (0x10, 0x10, 'PN', f'SYNTHETIC^PHANTOM{clinic}'), (0x10, 0x20, 'LO', f'SYNTHETIC-{clinic}'),
        (0x10, 0x30, 'DA', ''), (0x10, 0x40, 'CS', ''), (0x18, 0x15, 'CS', 'PHANTOM'),
        (0x18, 0x5100, 'CS', 'HFS'), (0x20, 0xD, 'UI', study), (0x20, 0xE, 'UI', series),
        (0x20, 0x10, 'SH', f'SYNTH{clinic}'), (0x20, 0x11, 'IS', '1'), (0x20, 0x13, 'IS', str(instance)),
        (0x20, 0x20, 'CS', 'L\\P'), (0x20, 0x32, 'DS', f'0\\0\\{instance - 1}'),
        (0x20, 0x37, 'DS', '1\\0\\0\\0\\1\\0'), (0x20, 0x52, 'UI', f'{study}.99'),
        (0x28, 2, 'US', 1), (0x28, 4, 'CS', 'MONOCHROME2'), (0x28, 0x10, 'US', 256),
        (0x28, 0x11, 'US', 256), (0x28, 0x30, 'DS', '0.5\\0.5'), (0x28, 0x100, 'US', 16),
        (0x28, 0x101, 'US', 12), (0x28, 0x102, 'US', 11), (0x28, 0x103, 'US', 0),
        (0x28, 0x1050, 'DS', '1800'), (0x28, 0x1051, 'DS', '3600'),
        (0x28, 0x1052, 'DS', '0'), (0x28, 0x1053, 'DS', '1'), (0x7FE0, 0x10, 'OW', bytes(pixels))]
    return b'\0' * 128 + b'DICM' + element(2, 0, 'UL', len(meta)) + meta + b''.join(element(*tag) for tag in tags)

def generate(output):
    output.mkdir(parents=True, exist_ok=True)
    studies = []
    for clinic in (1, 2):
        instances = []
        for instance in (1, 2):
            data = dicom(clinic, instance)
            name = f'phantom-{clinic}-{instance}.dcm'
            (output / name).write_bytes(data)
            instances.append({'file': name, 'instance_uid': f'{BASE}.{clinic}.1.{instance}',
                              'sha256': hashlib.sha256(data).hexdigest(), 'frame_count': 1})
        studies.append({'catalog_id': f'18000000-0000-0000-0000-00000000000{clinic}',
                        'clinic_id': f'clinic-{chr(96 + clinic)}', 'display_label': f'Synthetic CR phantom {clinic}',
                        'study_uid': f'{BASE}.{clinic}', 'series_uid': f'{BASE}.{clinic}.1',
                        'study_count': 1, 'series_count': 1, 'instance_count': 2, 'instances': instances})
    return {'format_version': 1, 'provenance': 'Generated exclusively by scripts/imaging/generate.py; mathematical geometric phantom; no patient or external source data.',
            'modality': 'CR', 'sop_class_uid': SOP, 'transfer_syntax_uid': TRANSFER,
            'rows': 256, 'columns': 256, 'bits_allocated': 16, 'bits_stored': 12,
            'photometric_interpretation': 'MONOCHROME2', 'image_orientation_patient': [1, 0, 0, 0, 1, 0],
            'private_tags': False, 'studies': studies}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--write-manifest', action='store_true')
    args = parser.parse_args()
    manifest = generate(args.output)
    if args.write_manifest:
        MANIFEST.write_text(json.dumps(manifest, indent=2) + '\n')
    elif manifest != json.loads(MANIFEST.read_text()):
        raise SystemExit('Synthetic manifest mismatch')
    print('Verified 2 synthetic studies, 2 series, 4 instances')
