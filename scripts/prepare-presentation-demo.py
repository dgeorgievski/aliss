#!/usr/bin/env python3
"""Guarded local #29 demo recreation. No host data deletion or seed profile."""
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PROJECT = 'aliss29-presentation'
LABEL = 'com.docker.compose.'
VOLUMES = {'aliss-postgres', 'aliss-synthetic-archive', 'aliss-synthetic-seed'}
NETWORKS = {'edge', 'aliss', 'imaging'}
SERVICES = {'postgres', 'keycloak', 'api', 'portal', 'orthanc', 'migrate', 'migrate-imaging', 'migrate-upload', 'migrate-reporting', 'migrate-report-amendments'}
BINDS = {
    'postgres': {'/docker-entrypoint-initdb.d/001_case_workflow.sql': 'deploy/local/postgres/001_case_workflow.sql'},
    'keycloak': {'/opt/keycloak/data/import/realm-aliss.json': 'deploy/local/keycloak/realm-aliss.json'},
    **{name: {f'/migrations/{file}': f'deploy/local/postgres/{file}'} for name, file in [
        ('migrate', '002_portal_discovery.sql'), ('migrate-imaging', '003_synthetic_imaging.sql'),
        ('migrate-upload', '004_browser_upload.sql'), ('migrate-reporting', '005_basic_reporting.sql'), ('migrate-report-amendments', '006_report_amendments.sql')]},
}
MIGRATIONS = {'migrate', 'migrate-imaging', 'migrate-upload', 'migrate-reporting', 'migrate-report-amendments'}
STORAGE = {'postgres': {'/var/lib/postgresql/data': 'aliss-postgres'}, 'orthanc': {'/var/lib/orthanc/db': 'aliss-synthetic-archive'}}

class Refused(Exception):
    pass

def require(condition, message):
    if not condition:
        raise Refused(message)

def safe_path(path):
    require(not any(p.is_symlink() for p in [path, *path.parents]), 'Symlink in local control/input path; inspect local setup.')

def environment():
    require(not any(k.startswith(('DOCKER_', 'COMPOSE_')) for k in os.environ), 'Unset Docker/Compose overrides; only the local colima context is supported.')
    return {k: v for k, v in os.environ.items() if not k.startswith(('ALISS_', 'DOCKER_', 'COMPOSE_'))} | {'DOCKER_CONTEXT': 'colima', 'COMPOSE_PROJECT_NAME': PROJECT}

class Demo:
    def __init__(self, env):
        self.env = env
        self.daemon = None
        self.stage = 'preflight'

    def run(self, args):
        result = subprocess.run(args, cwd=ROOT, env=self.env, capture_output=True, text=True)
        if result.returncode != 0:
            # Only fixed allowlisted diagnoses may reach operator output. Never
            # relay raw subprocess output, resolved config, or credential values.
            detail = result.stderr + result.stdout
            if 'all predefined address pools have been fully subnetted' in detail:
                raise Refused('Docker network address pools are exhausted. Ask the local operator to resolve network capacity; do not prune unrelated resources. Rerun this guarded command only after resolution.')
            raise Refused(f'{self.stage} command failed. Resolve local prerequisites and rerun this same guarded command; no automatic recovery was attempted.')
        return result.stdout.strip()

    def docker(self, *args):
        return self.run(['docker', *args])

    def compose(self, *args):
        return self.run([str(ROOT / 'scripts/compose-local.sh'), '-p', PROJECT, *args])

    def identity(self):
        context = json.loads(self.docker('context', 'inspect', 'colima'))[0]
        endpoint = context['Endpoints']['docker']['Host']
        require(endpoint == 'unix://' + str(Path.home() / '.colima/default/docker.sock'), 'Unsupported Docker endpoint; expected local default Colima socket.')
        identity = self.docker('info', '--format', '{{.ID}}')
        require(bool(identity) and (self.daemon is None or self.daemon == identity), 'Docker daemon changed; refusing mutation.')
        self.daemon = identity
        return {'project': PROJECT, 'daemon': identity, 'endpoint': endpoint, 'repository': str(ROOT)}

    def configuration(self):
        config = json.loads(self.compose('config', '--format', 'json'))
        require(config['name'] == PROJECT and set(config['networks']) == NETWORKS and set(config['volumes']) == VOLUMES - {'aliss-synthetic-seed'}, 'Unexpected Compose resource configuration.')
        require(set(config['services']) == SERVICES, 'Unexpected Compose services or active profile.')
        for kind, keys in [('volumes', VOLUMES), ('networks', NETWORKS)]:
            for key in keys & set(config[kind]):
                entry = config[kind][key]
                require(entry.get('name') == f'{PROJECT}_{key}' and not entry.get('external') and not entry.get('driver_opts'), 'Custom/external Compose storage or network refused.')
        for service, entry in config['services'].items():
            temporary = entry.get('tmpfs', [])
            if service in MIGRATIONS:
                require(temporary == ['/var/lib/postgresql/data'], 'Migration scratch storage must use the fixed tmpfs mount.')
            for target in temporary:
                self.mount(service, 'tmpfs', '', target.split(':', 1)[0], True, configured=True)
            expected = set(BINDS.get(service, {})) | set(STORAGE.get(service, {}))
            require({v['target'] for v in entry.get('volumes', [])} == expected, 'Missing or unexpected Compose storage mount.')
            for mount in entry.get('volumes', []):
                self.mount(service, mount['type'], mount['source'], mount['target'], not mount.get('read_only', False), configured=True)
        return config

    def mount(self, service, kind, source, target, writable, configured=False):
        if kind == 'bind':
            expected = BINDS.get(service, {}).get(target)
            require(expected is not None and source == str(ROOT / expected) and not writable, 'Unexpected or writable host bind mount refused.')
            safe_path(Path(source))
        elif kind == 'volume':
            expected = STORAGE.get(service, {}).get(target)
            require(expected is not None and source == (expected if configured else f'{PROJECT}_{expected}'), 'Unexpected named/anonymous volume refused.')
        elif kind == 'tmpfs':
            require((service in {'api', 'portal'} and target == '/tmp') or (service in MIGRATIONS and target == '/var/lib/postgresql/data'), 'Unexpected temporary mount refused.')
        else:
            raise Refused('Unsupported mount type.')

    def inventory(self):
        result = {'containers': [], 'volumes': [], 'networks': []}
        # Inspect all resources so name collisions and foreign attachments cannot hide behind labels.
        for kind, listing, inspect in [
            ('containers', ['ps', '-aq'], ['inspect']),
            ('volumes', ['volume', 'ls', '-q'], ['volume', 'inspect']),
            ('networks', ['network', 'ls', '-q'], ['network', 'inspect']),
        ]:
            ids = self.docker(*listing).split()
            objects = json.loads(self.docker(*inspect, *ids)) if ids else []
            for obj in objects:
                labels = (obj.get('Config', {}).get('Labels') if kind == 'containers' else obj.get('Labels')) or {}
                name = obj.get('Name', '').lstrip('/')
                owned = labels.get(LABEL + 'project') == PROJECT
                require(not name.startswith(PROJECT) or owned, 'Unowned resource collides with dedicated project name.')
                if not owned:
                    if kind == 'containers':
                        require(not any(m.get('Name', '').startswith(PROJECT + '_') for m in obj.get('Mounts', [])), 'Foreign container uses dedicated storage.')
                        require(not any(n.startswith(PROJECT + '_') for n in obj.get('NetworkSettings', {}).get('Networks', {})), 'Foreign container uses dedicated network.')
                    continue
                if kind == 'containers':
                    service = labels.get(LABEL + 'service')
                    require(service in SERVICES and name == f'{PROJECT}-{service}-1' and labels.get(LABEL + 'oneoff', '').lower() == 'false', 'Unexpected service/container ownership.')
                    for mount in obj.get('Mounts', []):
                        self.mount(service, mount['Type'], mount.get('Name') if mount['Type'] == 'volume' else mount.get('Source'), mount['Destination'], mount.get('RW', False))
                    result[kind].append(obj['Id'])
                else:
                    key = labels.get(LABEL + ('volume' if kind == 'volumes' else 'network'))
                    require(key in (VOLUMES if kind == 'volumes' else NETWORKS) and name == f'{PROJECT}_{key}', 'Unexpected resource ownership.')
                    if kind == 'volumes':
                        require(obj.get('Driver') == 'local' and not obj.get('Options'), 'Custom volume driver/options refused.')
                    result[kind].append(name)
        return {key: sorted(value) for key, value in result.items()}

    def port(self, inventory):
        ids = self.docker('ps', '-q', '--filter', 'publish=8080').split()
        require(all(i in inventory['containers'] or any(c.startswith(i) for c in inventory['containers']) for i in ids), 'Port 8080 belongs to another environment; stop it explicitly before preparation.')
        if not ids:
            with socket.socket() as sock:
                try:
                    sock.bind(('127.0.0.1', 8080))
                except OSError:
                    raise Refused('Port 8080 is occupied; resolve the unrelated listener explicitly.')

    def execute(self, marker):
        identity = self.identity()
        self.configuration()
        inventory = self.inventory()
        self.port(inventory)
        safe_path(marker)
        if marker.exists():
            require(json.loads(marker.read_text()) == identity, 'Ownership marker does not match this repository and daemon.')
        else:
            require(not any(inventory.values()), 'Existing target has no ownership marker; refusing adoption.')
        print(f'Disposable project: {PROJECT}; context: colima; local default socket')
        print('Deletes only this project’s containers, networks and PostgreSQL/archive/optional seed volumes.')
        print('All uploads, UID reservations, cases, assignments, reports and local audit history will be lost.')
        print('Verified container IDs: ' + (', '.join(inventory['containers']) or '(none)'))
        print('Verified networks: ' + (', '.join(inventory['networks']) or '(none)'))
        print('Existing named volumes: ' + (', '.join(inventory['volumes']) or '(none)'))
        print('Named volumes: ' + ', '.join(f'{PROJECT}_{v}' for v in sorted(VOLUMES)))
        print('Host fixtures, credentials and unrelated environments are preserved. Seed profile stays disabled.')
        try:
            answer = input(f'Type {PROJECT} to prepare/recreate: ')
        except EOFError:
            raise Refused('Confirmation missing; nothing deleted.')
        require(answer == PROJECT, 'Confirmation did not match; nothing deleted.')
        require(self.identity() == identity and self.inventory() == inventory, 'Resources changed after preview; rerun and review the new target.')
        if not marker.exists():
            with marker.open('x') as stream:
                json.dump(identity, stream)
        self.stage = 'disposal'
        if inventory['containers']:
            self.docker('rm', '-f', *inventory['containers'])
        if inventory['networks']:
            self.docker('network', 'rm', *inventory['networks'])
        if inventory['volumes']:
            self.docker('volume', 'rm', *inventory['volumes'])
        require(not any(self.inventory().values()), 'Disposal incomplete; startup refused. Rerun guarded preparation.')
        self.identity()
        self.stage = 'startup'
        self.compose('up', '-d', '--build', '--wait', '--wait-timeout', '180')
        self.stage = 'identity initialization'
        self.run([str(ROOT / 'scripts/seed-passwords.sh')])
        self.stage = 'empty-state verification'
        tables = ['cases', 'demo_studies', 'demo_instances', 'study_uploads', 'upload_uid_claims', 'case_reports', 'case_report_heads', 'case_report_drafts', 'case_report_versions', 'audit_events', 'report_audit_events', 'upload_events', 'image_access_decisions']
        query = 'SELECT ' + '+'.join(f'(SELECT count(*) FROM {t})' for t in tables) + ';'
        require(self.compose('exec', '-T', 'postgres', 'psql', '-U', 'aliss_app', '-d', 'aliss', '-Atc', query) == '0', 'Database is not at the expected empty starting state.')
        probe = "import os,json,urllib.request; r=urllib.request.Request('http://127.0.0.1:8042/statistics'); import base64; r.add_header('Authorization','Basic '+base64.b64encode(('aliss:'+json.loads(os.environ['ORTHANC__REGISTERED_USERS'])['aliss']).encode()).decode()); d=json.load(urllib.request.urlopen(r)); assert all(d[k]==0 for k in ['CountStudies','CountSeries','CountInstances'])"
        self.compose('exec', '-T', 'orthanc', 'python3', '-c', probe)
        self.identity()
        self.inventory()
        print('Ready: http://127.0.0.1:8080 — empty database and archive, demo identities initialized; no studies seeded.')

def fixtures():
    output = ROOT / '.local/presentation-upload'
    safe_path(output)
    manifest = json.loads((ROOT / 'fixtures/xray/synthetic/manifest.json').read_text())
    if not output.exists():
        spec = importlib.util.spec_from_file_location('synthetic', ROOT / 'scripts/imaging/generate.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        generated = module.generate(output)
        require(generated == manifest, 'Generated fixture inventory differs from approved manifest.')
    for study in manifest['studies']:
        for entry in study['instances']:
            file = output / entry['file']
            safe_path(file)
            require(file.is_file() and hashlib.sha256(file.read_bytes()).hexdigest() == entry['sha256'], 'Prepared upload fixture missing/changed; inspect it without overwriting source files.')
    print('Upload fixture: .local/presentation-upload/phantom-1-1.dcm (approved synthetic CR; not seeded).')

def main():
    require(len(sys.argv) == 1, 'No target overrides or force option are supported.')
    env = environment()
    local = ROOT / '.local'
    safe_path(local)
    local.mkdir(exist_ok=True)
    lock = local / 'presentation-demo.lock'
    safe_path(lock)
    with lock.open('a') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused('Another preparation is running; wait for it to finish.')
        credentials = ROOT / 'deploy/local/.env'
        safe_path(credentials)
        require(credentials.is_file(), 'Initialize local credentials using the existing setup instructions first.')
        content = credentials.read_text()
        require(not any(line.strip().startswith(('DOCKER_', 'COMPOSE_', 'export DOCKER_', 'export COMPOSE_')) for line in content.splitlines()), 'Docker/Compose overrides in credential file refused.')
        require(any(line.startswith('ALISS_DEMO_PASSWORD=') and line.split('=', 1)[1].strip(" '\"") for line in content.splitlines()), 'Set the local demo password before preparation.')
        fixtures()
        protected = [credentials, *[p for p in (ROOT / 'fixtures').rglob('*') if p.is_file()], *[p for p in (local / 'presentation-upload').rglob('*') if p.is_file()]]
        def snapshot():
            return {str(p): (hashlib.sha256(p.read_bytes()).digest(), p.stat().st_mode) for p in protected}
        before = snapshot()
        try:
            Demo(env).execute(local / 'presentation-demo-owner.json')
        finally:
            require(snapshot() == before, 'Protected input content or permissions changed during preparation; investigate before demo.')
        print('Protected credential and fixture content/permissions unchanged.')

if __name__ == '__main__':
    try:
        main()
    except (Refused, OSError, ValueError, KeyError, KeyboardInterrupt):
        error = sys.exc_info()[1]
        print(str(error) if isinstance(error, Refused) else 'Preparation interrupted or local prerequisites invalid. Inspect setup and rerun the same guarded command; no readiness claimed.', file=sys.stderr)
        sys.exit(1)
