#!/usr/bin/env python3
"""Operator cleanup of the registered presentation demo; preview by default."""
import argparse
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys

spec = importlib.util.spec_from_file_location(
    'presentation', Path(__file__).resolve().with_name('prepare-presentation-demo.py'))
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


class Cleanup(demo.Demo):
    def no_other_running_containers(self, inventory):
        running = self.docker('ps', '-q', '--no-trunc').split()
        demo.require(set(running) <= set(inventory['containers']),
                     'Other containers are running on Colima; stop them explicitly before requesting Colima shutdown.')

    def cleanup(self, marker, execute=False, delete_data=False, stop_colima=False):
        identity = self.identity()
        demo.safe_path(marker)
        demo.require(marker.is_file(), 'Presentation ownership marker missing; cleanup will not adopt resources.')
        demo.require(json.loads(marker.read_text()) == identity,
                     'Ownership marker does not match this repository and daemon.')
        inventory = self.inventory()
        if stop_colima:
            self.no_other_running_containers(inventory)
        print(f'Project: {demo.PROJECT}; context: colima; profile: default')
        for kind in ('containers', 'networks', 'volumes'):
            action = 'remove' if kind != 'volumes' or delete_data else 'preserve'
            print(f'{kind} ({action}): ' + (', '.join(inventory[kind]) or '(none)'))
        if delete_data:
            print('Deletes demo PostgreSQL records, reports, audit history, uploads and the Orthanc archive.')
        else:
            print('PostgreSQL and archive data remain available for the next demo startup.')
        print('Colima: ' + ('stop default profile after cleanup' if stop_colima else 'leave running'))
        print('Host databases, fixtures, credentials, ownership marker and other projects are preserved.')
        if not execute:
            print('Preview only. Add --execute to apply this plan with interactive confirmation.')
            return
        try:
            answer = input(f'Type {demo.PROJECT} to confirm cleanup: ')
        except EOFError:
            raise demo.Refused('Confirmation missing; nothing changed.')
        demo.require(answer == demo.PROJECT, 'Confirmation did not match; nothing changed.')
        demo.require(self.identity() == identity and self.inventory() == inventory,
                     'Resources changed after preview; rerun and review the new target.')
        demo.require(json.loads(marker.read_text()) == identity, 'Ownership marker changed after preview.')
        if stop_colima:
            self.no_other_running_containers(inventory)
        self.stage = 'demo cleanup'
        if inventory['containers']:
            self.docker('rm', '-f', *inventory['containers'])
        if inventory['networks']:
            self.docker('network', 'rm', *inventory['networks'])
        if delete_data and inventory['volumes']:
            self.docker('volume', 'rm', *inventory['volumes'])
        remaining = self.inventory()
        demo.require(not remaining['containers'] and not remaining['networks'], 'Cleanup incomplete; no success claimed.')
        demo.require(remaining['volumes'] == ([] if delete_data else inventory['volumes']),
                     'Unexpected remaining storage; no success claimed.')
        self.identity()
        if stop_colima:
            self.no_other_running_containers(remaining)
            self.stage = 'Colima shutdown'
            self.run(['colima', '--profile', 'default', 'stop'])
        print('Cleanup complete.' + (' Colima default profile stopped.' if stop_colima else ''))


def main():
    parser = argparse.ArgumentParser(
        prog='./scripts/cleanup-demo.sh',
        description=(
            'Clean up the registered aliss29-presentation demo on the local default\n'
            'Colima profile. With no flags, preview cleanup without removing resources.\n'
            'Use flags below to select actions; there are no subcommands.'),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog='''Examples:
  ./scripts/cleanup-demo.sh
      Preview removal of demo containers/networks; preserve database and archive.
  ./scripts/cleanup-demo.sh --execute
      Remove demo containers/networks after interactive confirmation; preserve data.
  ./scripts/cleanup-demo.sh --delete-data --stop-colima
      Preview data deletion and Colima shutdown without applying changes.
  ./scripts/cleanup-demo.sh --execute --delete-data --stop-colima
      Also permanently delete demo data and stop Colima after confirmation.

Requirements:
  Python 3, Docker CLI, a running default Colima Docker daemon, and the existing
  presentation ownership marker. --stop-colima also requires the Colima CLI.
  Unset Docker, Compose, Colima and Lima environment overrides before cleanup.
  -h/--help works without a running daemon or registered demo.

Safety:
  Execution requires typing aliss29-presentation. Data deletion includes reports,
  audit history, uploads and the imaging archive. Colima shutdown refuses other
  running Docker containers and interrupts any non-Docker work in that shared VM.
  Other projects, host PostgreSQL, fixtures, credentials and the VM disk remain.

Details: docs/runbooks/presentation-demo.md (Cleanup after a demo)
''')
    parser.add_argument('--execute', action='store_true', help='apply cleanup after typing the project name; otherwise preview only')
    parser.add_argument('--delete-data', action='store_true', help='also delete this demo\'s PostgreSQL, archive and seed volumes')
    parser.add_argument('--stop-colima', action='store_true', help='also stop default Colima profile; refuse unrelated running containers')
    args = parser.parse_args()
    demo.require(not any(k.startswith(('COLIMA_', 'LIMA_')) for k in os.environ),
                 'Unset Colima/Lima overrides; cleanup supports only the default local profile.')
    demo.require(not args.stop_colima or shutil.which('colima') is not None,
                 'Colima CLI is required for --stop-colima; nothing changed.')
    env = demo.environment()
    local = demo.ROOT / '.local'
    demo.safe_path(local)
    demo.require(local.is_dir(), 'No registered presentation demo; nothing to clean up.')
    lock = local / 'presentation-demo.lock'
    demo.safe_path(lock)
    with lock.open('a') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise demo.Refused('Another presentation preparation/cleanup is running; wait for it to finish.')
        Cleanup(env).cleanup(local / 'presentation-demo-owner.json', **vars(args))


if __name__ == '__main__':
    try:
        main()
    except (demo.Refused, OSError, ValueError, KeyError, KeyboardInterrupt) as error:
        print(str(error) if isinstance(error, demo.Refused) else
              'Cleanup interrupted or local prerequisites invalid; no success claimed. Inspect setup and rerun the same command.', file=sys.stderr)
        sys.exit(1)
