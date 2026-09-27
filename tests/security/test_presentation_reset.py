"""Focused operator boundary tests; no Docker daemon or destructive operations."""
import contextlib
import fcntl
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('reset', Path(__file__).resolve().parents[2] / 'scripts/prepare-presentation-demo.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class FakeDocker(m.Demo):
    def __init__(self):
        super().__init__({})
        self.objects = {'containers': [], 'volumes': [], 'networks': []}
        self.commands = []
        self.fail = None
    def docker(self, *args):
        self.commands.append(args)
        if args == ('context', 'inspect', 'colima'):
            return json.dumps([{'Endpoints': {'docker': {'Host': 'unix://' + str(Path.home() / '.colima/default/docker.sock')}}}])
        if args[0] == 'info':
            return 'daemon-one'
        if args == ('ps', '-aq'):
            return ' '.join(o['Id'] for o in self.objects['containers'])
        if args[:2] in [('volume', 'ls'), ('network', 'ls')]:
            return ' '.join(o['Name'] for o in self.objects['volumes' if args[0] == 'volume' else 'networks'])
        if args[0] == 'inspect':
            return json.dumps(self.objects['containers'])
        if args[:2] in [('volume', 'inspect'), ('network', 'inspect')]:
            return json.dumps(self.objects['volumes' if args[0] == 'volume' else 'networks'])
        if args[0] == 'rm':
            self.objects['containers'] = []
        elif args[:2] == ('network', 'rm'):
            self.objects['networks'] = []
        elif args[:2] == ('volume', 'rm'):
            if self.fail == 'volume':
                raise m.Refused('injected disposal failure')
            self.objects['volumes'] = []
        return ''
    def configuration(self):
        return {}
    def port(self, inventory):
        pass
    def compose(self, *args):
        self.commands.append(('compose', *args))
        if self.fail == 'start' and args[0] == 'up':
            raise m.Refused('injected startup failure')
        return '0' if 'postgres' in args else ''
    def run(self, args):
        self.commands.append(tuple(args))
        return ''

def volume(key='aliss-postgres'):
    return {'Name': f'{m.PROJECT}_{key}', 'Labels': {m.LABEL+'project': m.PROJECT, m.LABEL+'volume': key}, 'Driver': 'local', 'Options': None}

def container(service='postgres', mounts=None, project=m.PROJECT):
    return {'Id': 'c1', 'Name': f'/{m.PROJECT}-{service}-1', 'Config': {'Labels': {m.LABEL+'project': project, m.LABEL+'service': service, m.LABEL+'oneoff': 'False'}}, 'Mounts': mounts or [], 'NetworkSettings': {'Networks': {}}}

class GuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.marker = Path(self.tmp.name).resolve() / 'owner.json'
        self.demo = FakeDocker()
        self.output = contextlib.redirect_stdout(io.StringIO())
        self.output.__enter__()
    def tearDown(self):
        self.output.__exit__(None, None, None)
        self.tmp.cleanup()
    def own(self):
        self.marker.write_text(json.dumps(self.demo.identity()))
    def execute(self, answer=m.PROJECT):
        with patch('builtins.input', return_value=answer):
            self.demo.execute(self.marker)
    def test_wrong_confirmation_and_eof_never_mutate(self):
        for answer in ['', 'yes', 'aliss', m.PROJECT+' ']:
            with self.assertRaises(m.Refused): self.execute(answer)
        with patch('builtins.input', side_effect=EOFError), self.assertRaises(m.Refused):
            self.demo.execute(self.marker)
        self.assertFalse(self.marker.exists())
        self.assertFalse(any(c[0] in {'rm', 'compose'} for c in self.demo.commands))
    def test_unmarked_existing_target_refused(self):
        self.demo.objects['volumes'] = [volume()]
        with self.assertRaisesRegex(m.Refused, 'no ownership'): self.execute()
    def test_wrong_daemon_marker_refused(self):
        self.marker.write_text('{}')
        with self.assertRaisesRegex(m.Refused, 'marker'): self.execute()
    def test_symlink_marker_refused(self):
        other = self.marker.with_name('other'); other.write_text('{}')
        self.marker.symlink_to(other)
        with self.assertRaisesRegex(m.Refused, 'Symlink'): self.execute()
    def test_override_environment_refused(self):
        for key in ['DOCKER_HOST', 'DOCKER_CONTEXT', 'COMPOSE_FILE', 'COMPOSE_PROJECT_NAME', 'COMPOSE_PROFILES']:
            with patch.dict(os.environ, {key: 'unexpected'}, clear=True), self.assertRaises(m.Refused): m.environment()
    def test_unowned_name_collision_refused(self):
        self.demo.objects['containers'] = [container(project='ordinary')]
        with self.assertRaisesRegex(m.Refused, 'Unowned'): self.demo.inventory()
    def test_custom_and_unknown_volume_refused(self):
        for obj in [volume('surprise'), volume() | {'Options': {'device': '/host'}}]:
            self.demo.objects['volumes'] = [obj]
            with self.assertRaises(m.Refused): self.demo.inventory()
    def test_foreign_attachment_refused(self):
        obj = container(project='ordinary'); obj['Name'] = '/ordinary'
        obj['Mounts'] = [{'Name': m.PROJECT+'_aliss-postgres'}]
        self.demo.objects['containers'] = [obj]
        with self.assertRaisesRegex(m.Refused, 'Foreign'): self.demo.inventory()
    def test_unexpected_bind_and_anonymous_mount_refused(self):
        for mount in [{'Type': 'bind', 'Source': '/host', 'Destination': '/data', 'RW': True}, {'Type': 'volume', 'Name': 'anonymous', 'Destination': '/var/lib/postgresql/data', 'RW': True}]:
            self.demo.objects['containers'] = [container(mounts=[mount])]
            with self.assertRaises(m.Refused): self.demo.inventory()
    def test_migration_scratch_tmpfs_allowed_but_anonymous_storage_refused(self):
        for service in m.MIGRATIONS:
            self.demo.mount(service, 'tmpfs', '', '/var/lib/postgresql/data', True)
            with self.assertRaisesRegex(m.Refused, 'anonymous'):
                self.demo.mount(service, 'volume', 'anonymous', '/var/lib/postgresql/data', True)
            with self.assertRaisesRegex(m.Refused, 'temporary'):
                self.demo.mount(service, 'tmpfs', '', '/unexpected', True)
        with self.assertRaisesRegex(m.Refused, 'temporary'):
            self.demo.mount('postgres', 'tmpfs', '', '/var/lib/postgresql/data', True)

    def test_missing_migration_tmpfs_refused_before_mutation(self):
        services = {name: {'volumes': []} for name in m.SERVICES}
        config = {'name': m.PROJECT, 'services': services,
                  'networks': {k: {'name': f'{m.PROJECT}_{k}'} for k in m.NETWORKS},
                  'volumes': {k: {'name': f'{m.PROJECT}_{k}'} for k in m.VOLUMES - {'aliss-synthetic-seed'}}}
        # Put a migration first to isolate its absent scratch-storage validation.
        config['services'] = {'migrate': services.pop('migrate'), **services}
        with patch.object(self.demo, 'compose', return_value=json.dumps(config)):
            with self.assertRaisesRegex(m.Refused, 'scratch storage'):
                m.Demo.configuration(self.demo)
        self.assertFalse(any(c[0] == 'rm' for c in self.demo.commands))

    def test_changed_inventory_after_confirmation_refused(self):
        def answer(_):
            self.demo.objects['volumes'] = [volume()]
            return m.PROJECT
        with patch('builtins.input', side_effect=answer), self.assertRaisesRegex(m.Refused, 'changed'): self.demo.execute(self.marker)
    def test_partial_disposal_does_not_start_and_rerun_finishes(self):
        self.own(); self.demo.objects['volumes'] = [volume()]; self.demo.fail = 'volume'
        with self.assertRaises(m.Refused): self.execute()
        self.assertFalse(any(c[:2] == ('compose', 'up') for c in self.demo.commands))
        self.demo.fail = None; self.execute()
        self.assertFalse(any(self.demo.objects.values()))
    def test_start_failure_can_rerun_without_adopting_foreign_data(self):
        self.demo.fail = 'start'
        with self.assertRaises(m.Refused): self.execute()
        self.assertTrue(self.marker.exists())
        self.demo.fail = None; self.execute()
    def test_remote_endpoint_and_changed_daemon_refused(self):
        original = self.demo.docker
        def remote(*args):
            if args[0] == 'context':
                return json.dumps([{'Endpoints': {'docker': {'Host': 'tcp://remote:2375'}}}])
            return original(*args)
        with patch.object(self.demo, 'docker', side_effect=remote), self.assertRaises(m.Refused): self.demo.identity()
        self.demo.daemon = 'different-daemon'
        with self.assertRaisesRegex(m.Refused, 'changed'): self.demo.identity()
    def test_foreign_network_attachment_refused(self):
        foreign = container(project='ordinary'); foreign['Name'] = '/ordinary'
        foreign['NetworkSettings']['Networks'] = {m.PROJECT+'_edge': {}}
        self.demo.objects['containers'] = [foreign]
        with self.assertRaisesRegex(m.Refused, 'Foreign'): self.demo.inventory()
    def test_unrelated_port_occupant_refused(self):
        with patch.object(self.demo, 'docker', return_value='foreign-container'), self.assertRaisesRegex(m.Refused, 'another environment'):
            m.Demo.port(self.demo, {'containers': []})
    def test_overlapping_run_refused_before_any_docker_call(self):
        root = Path(self.tmp.name).resolve(); (root/'.local').mkdir()
        with (root/'.local/presentation-demo.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(m, 'ROOT', root), patch.object(m.sys, 'argv', ['prepare']), patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(m.Refused, 'Another preparation'):
                m.main()
    def test_arguments_cannot_select_ordinary_project(self):
        with patch.object(m.sys, 'argv', ['prepare', '--project', 'ordinary']), self.assertRaisesRegex(m.Refused, 'No target'):
            m.main()
    def test_writable_known_bind_refused(self):
        with self.assertRaisesRegex(m.Refused, 'writable'):
            self.demo.mount('keycloak', 'bind', str(m.ROOT/'deploy/local/keycloak/realm-aliss.json'), '/opt/keycloak/data/import/realm-aliss.json', True)

    def test_unrelated_resources_and_host_inputs_unchanged(self):
        foreign = container(project='ordinary'); foreign['Name'] = '/ordinary'
        self.demo.objects['containers'] = [foreign]
        source = self.marker.with_name('source'); source.write_bytes(b'fixture-or-credential')
        self.execute()
        self.assertEqual(self.demo.objects['containers'], [foreign])
        self.assertEqual(source.read_bytes(), b'fixture-or-credential')
        self.assertFalse(any('prune' in c or 'down' in c for c in self.demo.commands))

class SanitizedDiagnostics(unittest.TestCase):
    def test_address_pool_failure_is_actionable_without_raw_output(self):
        with patch.object(m.subprocess, 'run') as run:
            run.return_value.returncode = 1
            run.return_value.stdout = 'private-output'
            run.return_value.stderr = 'private-detail all predefined address pools have been fully subnetted'
            with self.assertRaises(m.Refused) as failure:
                m.Demo({}).run(['docker', 'compose'])
            self.assertIn('network address pools are exhausted', str(failure.exception))
            self.assertNotIn('private', str(failure.exception))

    def test_unknown_failure_does_not_relay_raw_output(self):
        with patch.object(m.subprocess, 'run') as run:
            run.return_value.returncode = 1
            run.return_value.stdout = 'private-output'
            run.return_value.stderr = 'private-detail'
            with self.assertRaises(m.Refused) as failure:
                m.Demo({}).run(['docker', 'compose'])
            self.assertIn('preflight command failed', str(failure.exception))
            self.assertNotIn('private', str(failure.exception))

if __name__ == '__main__': unittest.main()
