#!/usr/bin/env python3
"""Import verified fixture bytes; publish catalog SQL only after archive verification."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time
import urllib.error
import urllib.request
from generate import generate, MANIFEST

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('Archive redirect denied')

class Archive:
    def __init__(self):
        # Fixed internal service only; credentials never leave the private archive network.
        self.origin = os.environ.get('ORTHANC_URL', 'http://orthanc:8042')
        if self.origin != 'http://orthanc:8042':
            raise ValueError('Only the internal archive origin is supported')
        password_file = os.environ.get('ORTHANC_PASSWORD_FILE')
        password = Path(password_file).read_text().strip() if password_file else os.environ['ORTHANC_PASSWORD']
        credential = os.environ.get('ORTHANC_USERNAME', 'aliss') + ':' + password
        self.auth = 'Basic ' + base64.b64encode(credential.encode()).decode()
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.ProxyHandler({}))

    def wait_ready(self):
        for attempt in range(30):
            try:
                self.request("/system")
                return
            except urllib.error.URLError:
                if attempt == 29:
                    raise ValueError("Archive did not become ready") from None
                time.sleep(1)

    def request(self, path, body=None, raw=False):
        req = urllib.request.Request(self.origin + path, data=body,
             headers={'Authorization': self.auth, 'Content-Type': 'application/dicom' if body is not None else 'application/json'})
        with self.opener.open(req, timeout=20) as response:
            limit = 8 * 1024 * 1024 if raw else 2 * 1024 * 1024
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError('Archive response exceeds seed bound')
            return data if raw else json.loads(data)

def literal(value):
    return "'" + str(value).replace("'", "''") + "'"

def validate_tags(tags, study, instance, manifest):
    expected = {'0020,000d': study['study_uid'], '0020,000e': study['series_uid'],
                '0008,0018': instance['instance_uid'], '0008,0016': manifest['sop_class_uid'],
                '0008,0060': 'CR', '0028,0004': 'MONOCHROME2',
                '0028,0010': '256', '0028,0011': '256', '0028,0100': '16', '0028,0101': '12',
                '0028,0103': '0', '0020,0037': '1\\0\\0\\0\\1\\0'}
    if manifest.get('preparation_version') == 1:
        expected = {**manifest['expected_tags'], **{tag: expected[tag] for tag in ('0020,000d', '0020,000e', '0008,0018', '0008,0016')}}
    for tag, value in expected.items():
        if str(tags.get(tag, {}).get('Value')) != value:
            raise ValueError('Stored fixture metadata mismatch')
    if any(int(tag[:4], 16) % 2 for tag in tags):
        raise ValueError('Private tag in fixture instance')
    if '0028,0008' in tags and str(tags['0028,0008']['Value']) != '1':
        raise ValueError('Unexpected frame count')

def seed(archive, output, manifest, directory):
    # Remove stale ready-publication artifact before any import or validation.
    output.unlink(missing_ok=True)
    statements = ['BEGIN;']
    for study in manifest['studies']:
        stored_instances = set()
        stored_series = set()
        stored_studies = set()
        actual_study_uid = None
        for instance in study['instances']:
            data = (directory / instance['file']).read_bytes()
            if hashlib.sha256(data).hexdigest() != instance['sha256']:
                raise ValueError('Fixture checksum mismatch')
            imported = archive.request('/instances', data)
            if imported.get('Status') not in ('Success', 'AlreadyStored'):
                raise ValueError('Archive import failed')
            archive_id = imported['ID']
            if not isinstance(archive_id, str) or not all(c in '0123456789abcdef-' for c in archive_id) or len(archive_id) != 44:
                raise ValueError('Invalid archive identifier')
            if hashlib.sha256(archive.request('/instances/' + archive_id + '/file', raw=True)).hexdigest() != instance['sha256']:
                raise ValueError('Stored fixture checksum mismatch')
            tags = archive.request('/instances/' + archive_id + '/tags')
            validate_tags(tags, study, instance, manifest)
            actual_study_uid = tags['0020,000d']['Value']
            info = archive.request('/instances/' + archive_id)
            series_id = info['ParentSeries']
            series = archive.request('/series/' + series_id)
            study_id = series['ParentStudy']
            stored_instances.add(archive_id)
            stored_series.add(series_id)
            stored_studies.add(study_id)
        if len(stored_studies) != 1 or len(stored_series) != 1 or len(stored_instances) != study['instance_count']:
            raise ValueError('Stored hierarchy counts mismatch')
        series = archive.request('/series/' + next(iter(stored_series)))
        stored_study = archive.request('/studies/' + next(iter(stored_studies)))
        if set(series['Instances']) != stored_instances or set(stored_study['Series']) != stored_series:
            raise ValueError('Stored hierarchy contains unexpected members')
        catalog = literal(study['catalog_id'])
        values = ','.join(map(literal, [study['catalog_id'], study['clinic_id'], actual_study_uid, study['display_label']]))
        statements.append('INSERT INTO demo_studies(catalog_id,clinic_id,study_uid,display_label,ready) VALUES (' + values + ',false) ON CONFLICT (catalog_id) DO UPDATE SET ready=false WHERE demo_studies.clinic_id=excluded.clinic_id AND demo_studies.study_uid=excluded.study_uid;')
        # Existing catalog identity/hierarchy may never silently change.
        statements.append("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM demo_studies WHERE catalog_id=" + catalog + ' AND clinic_id=' + literal(study['clinic_id']) + ' AND study_uid=' + literal(actual_study_uid) + ") THEN RAISE EXCEPTION 'Fixture catalog identity mismatch'; END IF; END $$;")
        for instance in study['instances']:
            statements.append('INSERT INTO demo_instances(catalog_id,series_uid,instance_uid,frame_count) VALUES (' + ','.join(map(literal, [study['catalog_id'], study['series_uid'], instance['instance_uid']])) + ',1) ON CONFLICT DO NOTHING;')
        hierarchy = ' OR '.join('(series_uid=' + literal(study['series_uid']) + ' AND instance_uid=' + literal(i['instance_uid']) + ' AND frame_count=1)' for i in study['instances'])
        statements.append('DO $$ BEGIN IF (SELECT count(*) FROM demo_instances WHERE catalog_id=' + catalog + ') <> ' + str(study['instance_count']) + ' OR EXISTS (SELECT 1 FROM demo_instances WHERE catalog_id=' + catalog + ' AND NOT (' + hierarchy + ")) THEN RAISE EXCEPTION 'Fixture catalog hierarchy mismatch'; END IF; END $$;")
        statements.append('UPDATE demo_studies SET ready=true WHERE catalog_id=' + catalog + ';')
    statements.append('COMMIT;')
    temporary = output.with_suffix('.tmp')
    temporary.write_text('\n'.join(statements) + '\n')
    temporary.replace(output)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--sql-output', type=Path, required=True)
    parser.add_argument('--public-fixture', type=Path)
    args = parser.parse_args()
    args.sql_output.unlink(missing_ok=True)
    try:
        with tempfile.TemporaryDirectory() as directory:
            if args.public_fixture:
                fixture_manifest = Path(__file__).resolve().parents[2] / 'fixtures/xray/public-radiograph/manifest.json'
                generated = json.loads(fixture_manifest.read_text())
                directory = args.public_fixture
            else:
                generated = generate(Path(directory))
                if generated != json.loads(MANIFEST.read_text()):
                    raise ValueError('Synthetic manifest mismatch')
            archive = Archive()
            archive.wait_ready()
            seed(archive, args.sql_output, generated, Path(directory))
        print('Verified archive; catalog SQL ready')
    except Exception:
        # Do not emit URLs, raw archive responses, credentials or UIDs on failures.
        raise SystemExit('Fixture seeding failed; catalog publication withheld') from None
