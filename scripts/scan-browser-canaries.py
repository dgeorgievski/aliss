#!/usr/bin/env python3
"""Read exact browser canaries from stdin; never write values or captured logs."""
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    canaries = json.load(sys.stdin)
    if not isinstance(canaries, list) or not canaries or not all(
        isinstance(value, str) and len(value) >= 8 for value in canaries
    ):
        return False
    root = Path(__file__).resolve().parent.parent
    result = subprocess.run(
        ["docker", "compose", "--env-file", "deploy/local/.env", "-f",
         "deploy/local/compose.yml", "logs", "--no-color"],
        cwd=root, capture_output=True, text=True, timeout=30, check=False,
    )
    if result.returncode or not result.stdout.strip():
        return False
    test_log = os.environ.get("ALISS_TEST_LOG")
    if not test_log:
        return False
    test_output = Path(test_log).read_text()
    if not test_output.strip():
        return False
    return not any(value in output for value in canaries for output in (result.stdout, test_output))


try:
    passed = main()
except Exception:
    passed = False
print("browser-protocol-logs-clean" if passed else "browser-protocol-log-check-failed")
sys.exit(0 if passed else 1)
