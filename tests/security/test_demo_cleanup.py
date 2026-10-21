"""Exercise cleanup against the existing fake Docker inventory; no live mutation."""
import contextlib
import importlib.util
import io
import json
import fcntl
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ROOT = Path(__file__).resolve().parents[2]
cleanup = load('cleanup', ROOT / 'scripts/cleanup-demo.py')
existing = load('reset_tests', Path(__file__).with_name('test_presentation_reset.py'))
# Both dynamically loaded scripts must share the same guard exception/class.
cleanup.demo = existing.m


class FakeCleanup(existing.FakeDocker):
    no_other_running_containers = cleanup.Cleanup.no_other_running_containers
    cleanup = cleanup.Cleanup.cleanup

    def docker(self, *args):
        if args == ('ps', '-q', '--no-trunc'):
            return getattr(self, 'running', '')
        return super().docker(*args)


class CleanupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.marker = Path(self.tmp.name).resolve() / 'owner.json'
        self.runtime = FakeCleanup()
        self.marker.write_text(json.dumps(self.runtime.identity()))
        self.runtime.objects['containers'] = [existing.container()]
        self.runtime.objects['volumes'] = [existing.volume(key) for key in sorted(cleanup.demo.VOLUMES)]
        self.runtime.objects['networks'] = [{
            'Name': cleanup.demo.PROJECT + '_edge',
            'Labels': {cleanup.demo.LABEL + 'project': cleanup.demo.PROJECT,
                       cleanup.demo.LABEL + 'network': 'edge'}}]
        self.output = io.StringIO()
        self.redirect = contextlib.redirect_stdout(self.output)
        self.redirect.__enter__()
        self.addCleanup(self.redirect.__exit__, None, None, None)

    def invoke(self, answer=cleanup.demo.PROJECT, **options):
        with patch('builtins.input', return_value=answer):
            self.runtime.cleanup(self.marker, **options)

    def mutations(self):
        return [c for c in self.runtime.commands if c[0] in {'rm', 'colima'} or c[:2] in {('volume', 'rm'), ('network', 'rm')}]

    def test_preview_never_prompts_or_mutates_even_with_deletion_flags(self):
        with patch('builtins.input', side_effect=AssertionError('preview prompted')):
            self.runtime.cleanup(self.marker, delete_data=True, stop_colima=True)
        self.assertFalse(self.mutations())
        self.assertIn('Preview only', self.output.getvalue())

    def test_execute_preserves_all_named_storage_and_marker(self):
        volumes = self.runtime.objects['volumes'][:]
        marker = self.marker.read_bytes()
        self.invoke(execute=True)
        self.assertEqual(self.runtime.objects['volumes'], volumes)
        self.assertEqual(self.marker.read_bytes(), marker)
        self.assertEqual(self.mutations(), [('rm', '-f', 'c1'), ('network', 'rm', cleanup.demo.PROJECT + '_edge')])

    def test_delete_and_shutdown_order_is_exact_and_repeatable(self):
        self.runtime.running = 'c1'
        original = self.runtime.docker
        def docker(*args):
            result = original(*args)
            if args[0] == 'rm':
                self.runtime.running = ''
            return result
        with patch.object(self.runtime, 'docker', side_effect=docker):
            self.invoke(execute=True, delete_data=True, stop_colima=True)
        self.assertFalse(any(self.runtime.objects.values()))
        commands = self.mutations()
        self.assertEqual(commands[2], ('volume', 'rm', *sorted(v['Name'] for v in [existing.volume(k) for k in cleanup.demo.VOLUMES])))
        self.assertEqual(commands[-1], ('colima', '--profile', 'default', 'stop'))
        self.runtime.commands.clear()
        self.invoke(execute=True, delete_data=True)
        self.assertFalse(self.mutations())

    def test_confirmation_mismatch_and_eof_refuse_without_mutation(self):
        for answer in ('', 'yes', 'aliss', cleanup.demo.PROJECT + ' '):
            with self.assertRaises(cleanup.demo.Refused):
                self.invoke(answer=answer, execute=True, delete_data=True)
        with patch('builtins.input', side_effect=EOFError), self.assertRaises(cleanup.demo.Refused):
            self.runtime.cleanup(self.marker, execute=True)
        self.assertFalse(self.mutations())

    def test_missing_wrong_and_symlink_marker_refuse(self):
        for content in (None, '{}'):
            if content is None:
                self.marker.unlink()
            else:
                self.marker.write_text(content)
            with self.assertRaises(cleanup.demo.Refused):
                self.invoke(execute=True)
        self.marker.unlink()
        self.marker.symlink_to(self.marker.with_name('absent'))
        with self.assertRaises(cleanup.demo.Refused):
            self.invoke(execute=True)
        self.assertFalse(self.mutations())

    def test_shared_colima_refusal_before_mutation(self):
        self.runtime.running = 'c1 unrelated'
        with self.assertRaisesRegex(cleanup.demo.Refused, 'Other containers'):
            self.invoke(execute=True, stop_colima=True)
        self.assertFalse(self.mutations())

    def test_foreign_storage_attachment_refuses(self):
        foreign = existing.container(project='other')
        foreign['Name'] = '/other'
        foreign['Mounts'] = [{'Name': cleanup.demo.PROJECT + '_aliss-postgres'}]
        self.runtime.objects['containers'].append(foreign)
        with self.assertRaisesRegex(cleanup.demo.Refused, 'Foreign'):
            self.invoke(execute=True, delete_data=True)
        self.assertFalse(self.mutations())

    def test_resource_change_during_confirmation_refuses(self):
        def confirm(_):
            self.runtime.objects['volumes'] = []
            return cleanup.demo.PROJECT
        with patch('builtins.input', side_effect=confirm), self.assertRaisesRegex(cleanup.demo.Refused, 'changed'):
            self.runtime.cleanup(self.marker, execute=True)
        self.assertFalse(self.mutations())

    def test_partial_failure_never_stops_colima_or_claims_success(self):
        self.runtime.fail = 'volume'
        with self.assertRaises(cleanup.demo.Refused):
            self.invoke(execute=True, delete_data=True, stop_colima=True)
        self.assertFalse(any(c[0] == 'colima' for c in self.runtime.commands))
        self.assertNotIn('Cleanup complete', self.output.getvalue())
        self.runtime.fail = None
        self.invoke(execute=True, delete_data=True)
        self.assertFalse(any(self.runtime.objects.values()))

    def test_unrelated_running_container_does_not_block_project_only_cleanup(self):
        foreign = existing.container(project='other')
        foreign['Id'] = 'other'
        foreign['Name'] = '/other'
        # Avoid deleting any demo container: the fake's rm clears all containers.
        self.runtime.objects['containers'] = [foreign]
        self.runtime.running = 'other'
        self.invoke(execute=True, delete_data=True)
        self.assertEqual(self.runtime.objects['containers'], [foreign])
        self.assertFalse(any(c[0] == 'colima' for c in self.runtime.commands))

    def test_new_running_container_after_cleanup_prevents_shutdown(self):
        with patch.object(self.runtime, 'no_other_running_containers',
                          side_effect=[None, None, cleanup.demo.Refused('Other containers')]):
            with self.assertRaises(cleanup.demo.Refused):
                self.invoke(execute=True, stop_colima=True)
        self.assertFalse(any(c[0] == 'colima' for c in self.runtime.commands))
        self.assertNotIn('Cleanup complete', self.output.getvalue())

    def test_failed_colima_shutdown_does_not_claim_success(self):
        with patch.object(self.runtime, 'run', side_effect=cleanup.demo.Refused('shutdown failed')):
            with self.assertRaises(cleanup.demo.Refused):
                self.invoke(execute=True, stop_colima=True)
        self.assertNotIn('Cleanup complete', self.output.getvalue())

    def test_runtime_overrides_refused_before_docker(self):
        for key in ('COLIMA_HOME', 'LIMA_HOME', 'DOCKER_HOST', 'COMPOSE_PROJECT_NAME'):
            with patch.dict(os.environ, {key: 'other'}, clear=True), \
                    patch.object(cleanup.sys, 'argv', ['cleanup']), \
                    self.assertRaises(cleanup.demo.Refused):
                cleanup.main()
        self.assertFalse(self.mutations())

    def test_shared_preparation_lock_prevents_cleanup(self):
        root = Path(self.tmp.name).resolve()
        (root / '.local').mkdir()
        with (root / '.local/presentation-demo.lock').open('a') as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(cleanup.demo, 'ROOT', root), \
                    patch.dict(os.environ, {}, clear=True), \
                    patch.object(cleanup.sys, 'argv', ['cleanup']), \
                    self.assertRaisesRegex(cleanup.demo.Refused, 'Another presentation'):
                cleanup.main()


if __name__ == '__main__':
    unittest.main()
