"""Explicit integration checks; requires the checksum-locked local source and pydicom."""
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import pydicom
from prepare_public import MANIFEST, RETAIN, SOURCE_SHA256, prepare, reconstruct, replacement_uid

SOURCE = Path(os.environ['ALISS_PUBLIC_SOURCE']) if 'ALISS_PUBLIC_SOURCE' in os.environ else next(Path('data').rglob('9031c87c-c0d6-4fe8-9f40-3b9ffa311eb1.dcm'), None)

@unittest.skipUnless(SOURCE, 'Explicit reviewed source prerequisite')
class PublicFixtureTests(unittest.TestCase):
    def setUp(self):
        self.source = SOURCE.read_bytes()
        self.manifest = json.loads(MANIFEST.read_text())

    def test_deterministic_pixels_display_and_recursive_inventory(self):
        first = reconstruct(self.source)
        self.assertEqual(first, reconstruct(self.source))
        self.assertEqual(hashlib.sha256(self.source).hexdigest(), SOURCE_SHA256)
        self.assertEqual(hashlib.sha256(first).hexdigest(), self.manifest['studies'][0]['instances'][0]['sha256'])
        original = pydicom.dcmread(io.BytesIO(self.source))
        derivative = pydicom.dcmread(io.BytesIO(first))
        for key in RETAIN:
            if key in original:
                self.assertEqual(derivative.data_element(key), original.data_element(key))
        self.assertFalse(any(e.tag.is_private or e.VR == 'SQ' for e in derivative.iterall()))
        self.assertEqual(derivative.PatientName, 'DEMO^RADIOGRAPH')
        self.assertEqual(derivative.StudyDate, '20000101')
        self.assertEqual(derivative.SOPInstanceUID, derivative.file_meta.MediaStorageSOPInstanceUID)
        identities = {replacement_uid(k) for k in ('study','series','instance')}
        for element in derivative:
            if element.VR == 'UI' and element.keyword != 'SOPClassUID':
                self.assertIn(element.value, identities)
        self.assertEqual(derivative.preamble, b'\0' * 128)
        self.assertNotIn('BurnedInAnnotation', derivative)
        self.assertNotIn('PatientIdentityRemoved', derivative)

    def test_checksum_failure_removes_stale_derivative(self):
        with tempfile.TemporaryDirectory() as directory:
            source, output = Path(directory)/'input', Path(directory)/'output'
            source.write_bytes(b'wrong')
            output.write_bytes(b'stale')
            with self.assertRaises(ValueError):
                prepare(source, output, self.manifest)
            self.assertFalse(output.exists())
            with self.assertRaises(ValueError):
                prepare(source, source, self.manifest)
            self.assertEqual(source.read_bytes(), b'wrong')

    def test_python_guard_preserves_symlink_and_hardlink_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / 'source.dcm'
            source.write_bytes(b'non-medical source preservation sentinel')
            for kind in ('symlink', 'hardlink'):
                output = root / kind
                if kind == 'symlink':
                    output.symlink_to(source)
                else:
                    os.link(source, output)
                with self.assertRaises(ValueError):
                    prepare(source, output, self.manifest)
                self.assertTrue(output.exists())
                self.assertEqual(output.read_bytes(), source.read_bytes())

    def test_atomic_success_and_derivative_hash_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'derivative.dcm'
            first = prepare(SOURCE, output, self.manifest)
            second = prepare(SOURCE, output, self.manifest)
            self.assertEqual(first, second)
            self.assertEqual(hashlib.sha256(output.read_bytes()).hexdigest(), first)
            invalid = copy.deepcopy(self.manifest)
            invalid['studies'][0]['instances'][0]['sha256'] = '0' * 64
            with self.assertRaises(ValueError):
                prepare(SOURCE, output, invalid)
            self.assertFalse(output.exists())
            self.assertEqual(hashlib.sha256(SOURCE.read_bytes()).hexdigest(), SOURCE_SHA256)

    def test_unexpected_structure_and_encoding_fail_closed(self):
        original = pydicom.dcmread(io.BytesIO(self.source))
        for key, value in [('Rows', 1), ('NumberOfFrames', 2), ('BitsStored', 12)]:
            changed = copy.deepcopy(original)
            setattr(changed, key, value)
            with patch('prepare_public.pydicom.dcmread', return_value=changed):
                with self.assertRaises(ValueError):
                    reconstruct(self.source)

if __name__ == '__main__':
    unittest.main()
