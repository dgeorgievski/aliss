"""Seed fictional accounts only in a dedicated issue31 verification project.
Run: COMPOSE_PROJECT_NAME=aliss31-rehearsal-20261001 python3 tests/security/seed-reporting-runtime.py
Existing local .env stays private. Never display subprocess arguments or output.
"""
import os
import re
import subprocess
from pathlib import Path

project = os.environ.get("COMPOSE_PROJECT_NAME", "")
if not re.fullmatch(r"aliss31-(qas|rehearsal)-[a-z0-9-]+", project):
    raise SystemExit("A dedicated issue31 verification project is required")
values = {}
for line in Path("deploy/local/.env").read_text().splitlines():
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        values[key] = value.strip().strip("\"'")
base = ["./scripts/compose-local.sh", "-p", project, "exec", "-T", "keycloak", "/opt/keycloak/bin/kcadm.sh"]
def run(arguments):
    result = subprocess.run(base + arguments, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise SystemExit("Dedicated fictional-user seed failed; no sensitive output displayed")
    return result.stdout
run(["config", "credentials", "--server", "http://localhost:8080", "--realm", "master", "--user", values["ALISS_KEYCLOAK_ADMIN_USER"], "--password", values["ALISS_KEYCLOAK_ADMIN_PASSWORD"]])
for user in ["clinic-user-a", "dispatcher-a", "radiologist-a-1", "radiologist-a-2", "administrator-a", "dispatcher-b", "radiologist-b-1", "clinic-user-b", "clinic-user-a-2"]:
    identities = run(["get", "users", "-r", "aliss", "-q", "username=" + user, "-q", "exact=true", "--fields", "id", "--format", "csv", "--noquotes"]).strip().splitlines()
    if not identities:
        raise SystemExit("Dedicated fictional account unavailable")
    run(["set-password", "-r", "aliss", "--userid", identities[-1], "--new-password", values["ALISS_DEMO_PASSWORD"]])
print("PASS dedicated fictional users seeded")
