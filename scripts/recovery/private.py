"""Private bounded recovery artifacts. Standard library only; no SQL execution."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
import tarfile
import tempfile

MAX_JSON = 8 * 1024 * 1024
MAX_COMPONENT = 512 * 1024 * 1024
MAX_MEMBERS = 20000
MAX_TOTAL = 1024 * 1024 * 1024
COMPONENTS = {'postgres.dump', 'orthanc.tar', 'integrity.json', 'identity.json'}

class Refused(Exception):
    """Only fixed, non-sensitive error codes cross the operator boundary."""

def require(ok, code):
    if not ok:
        raise Refused(code)

def safe_path(path):
    path = Path(path).absolute()
    require(not any(p.is_symlink() for p in (path, *path.parents)), 'path-symlink')
    return path

def private_dir(path):
    path = safe_path(path)
    info = path.stat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'private-directory-required')
    return path

def sync_dir(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def write(path, data):
    path = safe_path(path)
    private_dir(path.parent)
    if not isinstance(data, bytes):
        data = json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    fd, name = tempfile.mkstemp(prefix='.pending-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
        sync_dir(path.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)

def open_private(path):
    safe_path(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    info = os.fstat(fd)
    if not (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1):
        os.close(fd)
        raise Refused('private-file-required')
    return os.fdopen(fd, 'rb')

def digest(path, limit=MAX_COMPONENT):
    with open_private(path) as stream:
        h = hashlib.sha256()
        size = 0
        while block := stream.read(1024 * 1024):
            size += len(block)
            require(size <= limit, 'component-limit')
            h.update(block)
        return {'bytes': size, 'sha256': h.hexdigest()}

def decode(data):
    require(len(data) <= MAX_JSON, 'json-size')
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result, 'json-duplicate-key')
            result[k] = v
        return result
    try:
        value = json.loads(data, object_pairs_hook=pairs,
                           parse_constant=lambda _: (_ for _ in ()).throw(Refused('json-constant')))
    except (ValueError, RecursionError, UnicodeError):
        raise Refused('json-format') from None
    count = 0
    def visit(v, depth):
        nonlocal count
        count += 1
        require(depth <= 20 and count <= 100000, 'json-complexity')
        if isinstance(v, dict):
            for key, child in v.items():
                require(len(key) <= 1024, 'json-key-limit')
                visit(child, depth + 1)
        elif isinstance(v, list):
            for child in v:
                visit(child, depth + 1)
    visit(value, 0)
    return value

def read(path):
    with open_private(path) as stream:
        return decode(stream.read(MAX_JSON + 1))

@contextlib.contextmanager
def lock(directory, name):
    private_dir(directory)
    path = safe_path(Path(directory) / (name + '.lock'))
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused('operation-busy') from None
        yield
    finally:
        os.close(fd)

def archive_inventory(path):
    """Validate effective GNU/PAX names without extracting or trusting owners."""
    digest(path)
    result = {}
    total = 0
    try:
        with open_private(path) as stream, tarfile.open(fileobj=stream, mode='r:') as archive:
            for member in archive:
                name = member.name
                while name.startswith('./'):
                    name = name[2:]
                if name in ('', '.') and member.isdir():
                    continue
                parts = name.rstrip('/').split('/')
                require(name and not name.startswith('/') and '\\' not in name
                        and len(name) <= 512 and len(parts) <= 16
                        and all(p not in ('', '.', '..') for p in parts), 'archive-path')
                name = '/'.join(parts)
                require(name not in result and len(result) < MAX_MEMBERS, 'archive-members')
                require((member.isfile() or member.isdir()) and not member.issparse()
                        and not member.linkname and not member.mode & 0o7022
                        and member.uid==0 and member.gid==0
                        and not any(k.startswith(('GNU.sparse', 'SCHILY', 'LIBARCHIVE')) for k in member.pax_headers),
                        'archive-type')
                require(0 <= member.size <= MAX_COMPONENT, 'archive-size')
                total += member.size
                require(total <= MAX_TOTAL, 'archive-total')
                for i in range(1, len(parts)):
                    require(result.get('/'.join(parts[:i]), {}).get('kind', 'directory') == 'directory', 'archive-parent')
                if member.isfile():
                    require(not any(k.startswith(name + '/') for k in result), 'archive-parent')
                    h = hashlib.sha256()
                    f = archive.extractfile(member)
                    remaining = member.size
                    while remaining:
                        block = f.read(min(1024 * 1024, remaining))
                        require(bool(block), 'archive-truncated')
                        h.update(block)
                        remaining -= len(block)
                    result[name] = {'kind': 'file', 'bytes': member.size, 'sha256': h.hexdigest()}
                else:
                    require(member.size == 0, 'archive-directory-size')
                    result[name] = {'kind': 'directory'}
    except (tarfile.TarError, EOFError, OSError):
        raise Refused('archive-format') from None
    return result

def validate_bundle(path, compatibility, trusted):
    path = private_dir(path)
    require(set(p.name for p in path.iterdir()) == COMPONENTS | {'manifest.json', 'COMPLETE'}, 'bundle-inventory')
    manifest = read(path / 'manifest.json')
    require(isinstance(manifest, dict) and set(manifest) == {'format', 'operation', 'created', 'compatibility', 'components'}, 'manifest-schema')
    require(isinstance(manifest['created'],str) and len(manifest['created'])<=40, 'manifest-created')
    require(manifest['format'] == 1 and manifest['compatibility'] == compatibility, 'bundle-compatibility')
    fingerprint = digest(path / 'manifest.json', MAX_JSON)['sha256']
    with open_private(path / 'COMPLETE') as stream:
        require(stream.read(66) == fingerprint.encode(), 'bundle-incomplete')
    require(trusted.get(manifest['operation']) == fingerprint, 'bundle-untrusted')
    require(set(manifest['components']) == COMPONENTS, 'component-inventory')
    for name in COMPONENTS:
        require(digest(path / name) == manifest['components'][name], 'component-checksum')
    read(path / 'integrity.json')
    read(path / 'identity.json')
    archive_inventory(path / 'orthanc.tar')
    return manifest


def stage_bundle(source, destination, compatibility, trusted):
    """Copy through no-follow descriptors; validate the private copy before loading."""
    validate_bundle(source, compatibility, trusted)
    require(not destination.exists(), 'staging-exists')
    destination.mkdir(mode=0o700)
    for name in sorted(COMPONENTS | {'manifest.json', 'COMPLETE'}):
        with open_private(source/name) as original, open(destination/name,'xb') as copy:
            os.chmod(destination/name,0o600)
            size=0
            while block:=original.read(1024*1024):
                size+=len(block)
                require(size<=MAX_COMPONENT,'staging-limit')
                copy.write(block)
            copy.flush();os.fsync(copy.fileno())
    sync_dir(destination)
    validate_bundle(destination,compatibility,trusted)
    return destination
