"""Bounded subprocess transport; output is private and never relayed on error."""
import os
import selectors
import subprocess
import time
from private import Refused, require

ENV = {k: v for k, v in os.environ.items() if not k.startswith(('DOCKER_', 'COMPOSE_', 'ALISS_'))}
ENV['DOCKER_CONTEXT'] = 'colima'

def run(argv, *, data=None, timeout=180, limit=16*1024*1024, output=None, env=None):
    child = subprocess.Popen(argv, stdin=subprocess.PIPE if data is not None else subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env or ENV,
                             start_new_session=True)
    selector = selectors.DefaultSelector()
    result = bytearray()
    total = 0
    deadline = time.monotonic() + timeout
    for pipe in (child.stdout, child.stderr):
        os.set_blocking(pipe.fileno(), False)
        selector.register(pipe, selectors.EVENT_READ)
    pending = memoryview(data or b'')
    if child.stdin:
        os.set_blocking(child.stdin.fileno(), False)
        selector.register(child.stdin, selectors.EVENT_WRITE)
    try:
        while selector.get_map():
            require(time.monotonic() < deadline, 'process-timeout')
            for key, _ in selector.select(0.1):
                pipe = key.fileobj
                if pipe is child.stdin:
                    if pending:
                        try:
                            pending = pending[os.write(pipe.fileno(), pending[:65536]):]
                        except BrokenPipeError:
                            pending = memoryview(b'')
                    if not pending:
                        selector.unregister(pipe)
                        pipe.close()
                    continue
                block = os.read(pipe.fileno(), 65536)
                if not block:
                    selector.unregister(pipe)
                    pipe.close()
                    continue
                total += len(block)
                require(total <= limit, 'process-output-limit')
                if pipe is child.stdout:
                    if output is None:
                        result.extend(block)
                    else:
                        output.write(block)
        require(child.wait(timeout=max(0.1, deadline-time.monotonic())) == 0, 'process-failed')
        return bytes(result)
    finally:
        selector.close()
        if child.poll() is None:
            # Own Popen handle, never a PID loaded from untrusted metadata.
            child.kill()
            child.wait(timeout=10)
        for pipe in (child.stdin, child.stdout, child.stderr):
            if pipe and not pipe.closed:
                pipe.close()
