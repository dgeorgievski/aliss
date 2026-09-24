"""Deterministic fixture and seed publication failure tests (Python stdlib)."""
import hashlib
import json
from pathlib import Path
import struct
import tempfile
import unittest
from generate import generate, dicom, MANIFEST, TRANSFER
from seed import Archive, seed, validate_tags
from unittest.mock import Mock


def tags(data):
    result = {}
    offset = 132
    while offset < len(data):
        group, tag = struct.unpack_from('<HH', data, offset)
        vr = data[offset + 4:offset + 6].decode()
        if vr in ('OB', 'OW', 'SQ', 'UN', 'UT'):
            length = struct.unpack_from('<I', data, offset + 8)[0]
            start = offset + 12
        else:
            length = struct.unpack_from('<H', data, offset + 6)[0]
            start = offset + 8
        value = data[start:start + length]
        if vr == 'US':
            value = str(struct.unpack('<H', value)[0])
        elif vr not in ('OW', 'OB', 'UL'):
            value = value.decode().rstrip('\0 ')
        result[f'{group:04x},{tag:04x}'] = {'Value': value}
        offset = start + length
    if offset != len(data):
        raise ValueError('Truncated DICOM')
    return result


class FakeArchive:
    def __init__(self):
        self.files = {}
        self.extra_member = False
        self.corrupt = False
        self.interrupt_after = None

    def request(self, path, body=None, raw=False):
        if body:
            if self.interrupt_after is not None and len(self.files) >= self.interrupt_after:
                raise ConnectionError("Interrupted archive import")
            identifier = hashlib.sha1(body).hexdigest()[:8] + '-' + hashlib.sha1(body).hexdigest()[8:16] + '-' + hashlib.sha1(body).hexdigest()[16:24] + '-' + hashlib.sha1(body).hexdigest()[24:32] + '-' + hashlib.sha1(body).hexdigest()[32:]
            existed = identifier in self.files
            self.files[identifier] = body
            return {'ID': identifier, 'Status': 'AlreadyStored' if existed else 'Success'}
        parts = path.strip('/').split('/')
        kind, identifier = parts[:2]
        if kind == 'instances':
            data = self.files[identifier]
            if len(parts) == 3:
                if parts[2] == 'file':
                    return data + b'x' if self.corrupt else data
                return tags(data)
            return {'ParentSeries': tags(data)['0020,000e']['Value']}
        if kind == 'series':
            members = [k for k, v in self.files.items() if tags(v)['0020,000e']['Value'] == identifier]
            return {'ParentStudy': identifier.rsplit('.', 1)[0], 'Instances': members + (['unexpected'] if self.extra_member else [])}
        return {'Series': [identifier + '.1']}


class FixtureTests(unittest.TestCase):
    def test_manifest_deterministic_and_expected_pixel_tags(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = generate(Path(directory))
            self.assertEqual(manifest, json.loads(MANIFEST.read_text()))
            for clinic, study in enumerate(manifest['studies'], 1):
                for number, instance in enumerate(study['instances'], 1):
                    data = dicom(clinic, number)
                    parsed = tags(data)
                    validate_tags(parsed, study, instance, manifest)
                    self.assertEqual(parsed['0002,0010']['Value'], TRANSFER)
                    self.assertEqual(len(parsed['7fe0,0010']['Value']), 256 * 256 * 2)
                    self.assertEqual(hashlib.sha256(data).hexdigest(), instance['sha256'])
                    self.assertFalse(any(int(t[:4], 16) % 2 for t in parsed))

    def test_repeated_seed_preserves_instances_and_sql(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = generate(root)
            archive = FakeArchive()
            output = root / 'catalog.sql'
            seed(archive, output, manifest, root)
            first = output.read_bytes()
            seed(archive, output, manifest, root)
            self.assertEqual(len(archive.files), 4)
            self.assertEqual(first, output.read_bytes())
            self.assertTrue(first.startswith(b'BEGIN;'))
            self.assertTrue(first.endswith(b'COMMIT;\n'))

    def test_mismatches_remove_publication_and_retry_recovers(self):
        for failure in ('checksum', 'stored', 'hierarchy'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                manifest = generate(root)
                output = root / 'catalog.sql'
                output.write_text('stale')
                archive = FakeArchive()
                if failure == 'checksum':
                    (root / manifest['studies'][0]['instances'][0]['file']).write_bytes(b'bad')
                elif failure == 'stored':
                    archive.corrupt = True
                else:
                    archive.extra_member = True
                with self.assertRaises(ValueError):
                    seed(archive, output, manifest, root)
                self.assertFalse(output.exists())
                generate(root)
                archive.corrupt = archive.extra_member = False
                seed(archive, output, manifest, root)
                self.assertTrue(output.exists())
                self.assertEqual(len(archive.files), 4)

    def test_interruption_between_studies_never_publishes_partial_catalog(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = generate(root)
            output = root / 'catalog.sql'
            archive = FakeArchive()
            archive.interrupt_after = 2
            with self.assertRaises(ConnectionError):
                seed(archive, output, manifest, root)
            self.assertEqual(len(archive.files), 2)
            self.assertFalse(output.exists())
            archive.interrupt_after = None
            seed(archive, output, manifest, root)
            self.assertEqual(len(archive.files), 4)
            self.assertTrue(output.exists())

    def test_public_expected_tags_do_not_weaken_synthetic(self):
        manifest = json.loads((MANIFEST.parent.parent / 'public-radiograph/manifest.json').read_text())
        study, instance = manifest['studies'][0], manifest['studies'][0]['instances'][0]
        values = {**manifest['expected_tags'], '0020,000d': study['study_uid'],
                  '0020,000e': study['series_uid'], '0008,0018': instance['instance_uid'],
                  '0008,0016': manifest['sop_class_uid']}
        parsed = {key: {'Value': value} for key, value in values.items()}
        validate_tags(parsed, study, instance, manifest)
        for tag in ('0028,0004', '0028,0010', '0028,0101', '0028,1050'):
            changed = {**parsed, tag: {'Value': 'wrong'}}
            with self.assertRaises(ValueError):
                validate_tags(changed, study, instance, manifest)
        synthetic = json.loads(MANIFEST.read_text())
        with self.assertRaises(ValueError):
            validate_tags(parsed, synthetic['studies'][0], synthetic['studies'][0]['instances'][0], synthetic)

    def test_response_bounds_keep_json_small_and_allow_reviewed_raw(self):
        archive = Archive.__new__(Archive)
        archive.origin, archive.auth = 'http://orthanc:8042', 'test'
        for raw, size, accepted in [(False, 2*1024*1024+1, False),
                                    (True, 7534000, True),
                                    (True, 8*1024*1024+1, False)]:
            response = Mock()
            response.read.return_value = b'x' * size
            context = Mock()
            context.__enter__ = Mock(return_value=response)
            context.__exit__ = Mock(return_value=False)
            archive.opener = Mock()
            archive.opener.open.return_value = context
            if accepted:
                self.assertEqual(len(archive.request('/instances/test/file', raw=raw)), size)
            else:
                with self.assertRaises(ValueError):
                    archive.request('/test', raw=raw)

    def test_separate_invocations_never_consume_each_others_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = generate(root)
            first, second = root / 'first.sql', root / 'second.sql'
            archive = FakeArchive()
            seed(archive, first, manifest, root)
            verified = first.read_bytes()
            second.write_text('stale')
            archive.corrupt = True
            with self.assertRaises(ValueError):
                seed(archive, second, manifest, root)
            self.assertFalse(second.exists())
            self.assertEqual(first.read_bytes(), verified)

    def test_manifest_instance_count_controls_sql(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = generate(root)
            for study in manifest['studies']:
                study['instances'] = study['instances'][:1]
                study['instance_count'] = 1
            output = root / 'catalog.sql'
            seed(FakeArchive(), output, manifest, root)
            self.assertIn(') <> 1 OR EXISTS', output.read_text())
            self.assertNotIn(') <> 2 OR EXISTS', output.read_text())

    def test_private_and_substituted_tags_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = generate(Path(directory))
            study = manifest['studies'][0]
            instance = study['instances'][0]
            for tag, value in [('0011,0010', 'PRIVATE'), ('0020,000d', 'different')]:
                parsed = tags(dicom(1, 1))
                parsed[tag] = {'Value': value}
                with self.assertRaises(ValueError):
                    validate_tags(parsed, study, instance, manifest)

if __name__ == '__main__':
    unittest.main()
