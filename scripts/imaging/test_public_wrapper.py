"""Exercise the real preparation shell entrypoint without Docker or medical data."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WRAPPER = Path(__file__).resolve().parents[1] / 'prepare-public-radiograph.sh'

class WrapperPreservationTests(unittest.TestCase):
    def test_source_collisions_fail_before_docker_and_preserve_every_alias(self):
        for kind in ('direct', 'relative', 'symlink', 'hardlink', 'source-file-alias', 'source-parent-alias', 'output-parent-alias'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                source_dir, output_dir = root / 'source', root / 'output'
                source_dir.mkdir()
                output_dir.mkdir()
                source = source_dir / 'radiograph.dcm'
                original = b'non-medical source preservation sentinel'
                source.write_bytes(original)
                source_inode = source.stat().st_ino
                argument = source
                if kind == 'direct':
                    output_dir = source_dir
                elif kind == 'relative':
                    output_dir = source_dir / '..' / 'source'
                elif kind == 'source-file-alias':
                    argument = root / 'source-link.dcm'
                    argument.symlink_to(source)
                    output_dir = source_dir
                elif kind in ('symlink', 'hardlink'):
                    target = output_dir / 'radiograph.dcm'
                    if kind == 'symlink':
                        target.symlink_to(source)
                    else:
                        os.link(source, target)
                else:
                    alias = root / 'alias'
                    alias.symlink_to(source_dir, target_is_directory=True)
                    output_dir = source_dir
                    if kind == 'source-parent-alias':
                        argument = alias / 'radiograph.dcm'
                    else:
                        output_dir = alias
                binaries = root / 'bin'
                binaries.mkdir()
                docker = binaries / 'docker'
                docker.write_text('#!/bin/sh\nprintf invoked > "$DOCKER_SENTINEL"\nexit 77\n')
                docker.chmod(0o755)
                marker = root / 'docker-invoked'
                env = {**os.environ, 'ALISS_RADIOGRAPH_OUTPUT_DIR': str(output_dir),
                       'DOCKER_SENTINEL': str(marker), 'PATH': str(binaries) + ':' + os.environ['PATH']}
                result = subprocess.run([str(WRAPPER), str(argument)], env=env, capture_output=True)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stderr, b'Source and derivative must be separate files\n')
                self.assertFalse(marker.exists())
                self.assertEqual(source.read_bytes(), original)
                self.assertEqual(source.stat().st_ino, source_inode)
                self.assertEqual((output_dir / 'radiograph.dcm').read_bytes(), original)

if __name__ == '__main__':
    unittest.main()
