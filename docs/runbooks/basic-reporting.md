# Basic reporting demonstration

Issues #27 and #31 extend [browser upload](browser-upload.md) (#25 / merged #26) with
fictional draft and finalized reports. Use installed Google Chrome only. This is
an engineering POC, not a diagnostic product. Human acceptance remains pending
until the owner completes the demo; automated checks cannot accept it.

## Dedicated environment

Prerequisites: ignored local `deploy/local/.env`, Docker, installed Google
Chrome, and either generated mathematical phantoms or the explicitly reviewed
public-radiograph derivative described in the upload runbook. Preserve source,
provenance and existing data. Never use identifiable/unreviewed studies.
Only one project can occupy the canonical loopback port 8080.

Use `aliss27-qas-20260925` for rehearsal. When preparing the human demo, stop the
rehearsal without removing its data and start a fresh presentation project:

```sh
COMPOSE_PROJECT_NAME=aliss27-qas-20260925 ./scripts/compose-local.sh stop
COMPOSE_PROJECT_NAME=aliss27-demo-20260925 ./scripts/start-local.sh
COMPOSE_PROJECT_NAME=aliss27-demo-20260925 ./scripts/seed-passwords.sh
python3 scripts/imaging/generate.py --output .local/upload-demo/synthetic
```

If that presentation project already contains the study, choose another unused
project name. Do not delete records, truncate tables, remove volumes or seed the
study into Orthanc: this journey starts with browser upload. Existing migrations
are additive and the reporting migration runs before API readiness through
Compose. Starting with existing volumes applies it without clearing prior data.
Never run independent manual migrations against an unrelated/shared project.

## Human Chrome journey

Use the existing privately stored local password. Sign out between identities;
do not include passwords, screenshots of protected data or report content in
GitHub evidence. Record only opaque references and observed outcomes.

1. Open `http://127.0.0.1:8080` as `clinic-user-a`. Upload the approved derivative
   or the two generated `phantom-1-1.dcm` / `phantom-1-2.dcm` files. Create a case
   after upload reaches ready. Note its case reference.
2. Sign out and enter as `dispatcher-a`. Assign that case to Synthetic
   Radiologist A1. Assignment does not grant reporting rights to Dispatcher.
3. Sign out and enter as `radiologist-a-1`. Open the assigned case, open images
   in OHIF, and return through the existing assigned-case route. Open reporting.
4. Enter clearly fictional Findings and Impression, for example a short statement
   that the text is a synthetic demonstration and conveys no interpretation.
   Observe unsaved status. Save draft and observe saved status/revision.
5. Return to the case and reopen reporting. Confirm both fields persisted. Edit
   a field and attempt navigation: cancel the unsaved warning and confirm edits
   remain. Save again and review the displayed persisted content.
6. Finalize using the explicit confirmation. Confirm Final state, author,
   server-recorded time and reviewed revision. No editing/reopening action is
   available for the finalized snapshot. Finalization is irreversible; corrections
   create a new amendment version.
7. Sign out and return as `clinic-user-a`. Open the clinic cases list. Confirm
   report availability for the reference, then open the finalized report.
   Drafts never appear as available or readable to this identity.
8. Print the finalized report. In Chrome's print dialog check the case reference,
   author, time, revision, Findings, Impression and demo/non-diagnostic label.
   Choose Save as PDF if desired. Handle this local artifact as demo material;
   application logout cannot revoke an already saved/printed copy.
9. Sign out. Confirm report content disappears. Optionally check the saved report
   URL as `radiologist-a-2` and `clinic-user-b`: access must be denied.
10. Record tester, actual Chrome version, exact Git commit and Compose project,
    observed result and limitations. The human decides acceptance and next action;
    do not merge, deploy, close or move the issue beyond Demo automatically.

## Operational rules and recovery

If startup fails with missing Docker networks or exhausted address pools, use
the [Colima maintenance runbook](colima-maintenance.md). A discovery timeout in
`seed-passwords.sh` can be a consequence of the stack failing to start; inspect
container state before retrying password seeding.

Each field is limited to 10,000 UTF-16 code units. Drafts may be blank; both
fields must contain non-whitespace text before finalization. Report revisions
are separate from case versions. Finalization freezes the saved reviewed revision
and records authenticated identity/time; it is not an electronic signature.

A recoverable save failure leaves authorized in-memory edits intact and unsaved.
Retry explicitly after resolving the cause. A revision conflict means another
request changed the report; do not silently overwrite it or automatically retry
against a new revision. Reload/reconcile intentionally. Session loss takes
priority over preservation: logout, expiry or account switching clear protected
text. No draft text is stored in localStorage, sessionStorage or IndexedDB.

Current Assigned cases cannot be reassigned. Reports do not add reassignment.
The [architecture decision](../adr/0004-basic-reporting.md) records the exact
role matrix, revision/atomic-audit policy and exceptional administrative assignment
behavior. [ADR 0005](../adr/0005-report-amendments.md) adds amendment drafts and immutable
finalized history while preserving this access matrix.

Stop the selected project without deleting data:

```sh
COMPOSE_PROJECT_NAME=aliss27-demo-20260925 ./scripts/compose-local.sh stop
```

Keep CI disabled. Retain unaffected upload/imaging evidence. Run only the focused
report checks recorded in the implementation checkpoint; broader regression and
other browsers await restoration after the first external demonstration.

## Focused reporting verification

Against the running QAS project, with existing local Node dependencies and Chrome:

```sh
COMPOSE_PROJECT_NAME=aliss27-qas-20260925 node tests/security/reporting-api.mjs
COMPOSE_PROJECT_NAME=aliss27-qas-20260925 ./scripts/verify-reporting-browser.sh
```

Both commands refuse the presentation project and retain their synthetic rows.
The API check uses real cookie sessions and direct report requests; it temporarily
injects a narrowly case-scoped audit failure and removes that test trigger in
`finally`. If forcibly interrupted during that injection, remove only the named
test trigger/function in the QAS project before retrying:

```sh
COMPOSE_PROJECT_NAME=aliss27-qas-20260925 ./scripts/compose-local.sh exec -T postgres psql -U aliss_app -d aliss -v ON_ERROR_STOP=1 -c 'drop trigger if exists report_check_fail_audit on report_audit_events; drop function if exists report_check_fail_audit();'
```

The browser wrapper creates a fresh synthetic assigned case for the reporting
boundary; it does not upload/seed images or verify OHIF. It uses the real API for
save/reopen/finalization/clinic access and injects only a recoverable save failure
in the browser. Print CSS and print invocation are automated; the actual Chrome
print dialog/PDF and full upload-to-report journey remain human demo steps.

## Amendment and history demonstration (#31)

Use a dedicated issue #31 QAS project for verification and fictional text only.
Apply migrations through Compose; 006 follows basic reporting before API startup.
Keep old reporting writers stopped. Legacy Finals become version 1 with unchanged
content, author, time and revision; legacy Drafts remain drafts. The legacy table
and audit rows are retained. Completion is transactional and reruns never recreate
a finalized draft. Returning to old application code after amendments requires
reconciliation rather than a simple restart.

1. As the assigned Radiologist, reopen a finalized report. Confirm version 1 is
   current and record its displayed attribution/time and content privately.
2. Begin an amendment with a clearly fictional nonblank reason. Confirm the reason
   and copied content appear in a separate editable draft. Save changed fictional
   text, navigate away and reopen the draft; verify saved content and fixed reason.
3. As the originating Clinic User, confirm the prior final remains current and
   available. The amendment draft and its reason must be inaccessible.
4. Return as the assigned Radiologist and explicitly finalize the saved amendment.
   Confirm version 2, predecessor 1, reason, author, server time and content hash.
5. Select version 1 from history. Verify its content and attribution/time remain
   unchanged and it is labeled historical. Select version 2 and verify current.
6. For each selected final, open Chrome print. Confirm the selected content,
   version, current/historical label, attribution, reason where present and demo
   label. Draft editor, reason input and editing controls must be absent.
7. Sign out; confirm protected history/reason/text clears. Record only sanitized
   outcomes, exact source commit, runtime project and actual Chrome version.
   Human acceptance and moving beyond Demo remain human-owned.

Draft revisions increase across amendments and differ from final version numbers.
Do not retry a conflict with a guessed newer revision. A delayed successful retry
of an older finalization returns that historical version and leaves a newer draft
intact. Reason changes, draft cancellation and concurrent legacy writers are outside
this slice. Hashes cover exact Findings/Impression only; immutable storage protects
other metadata. A content hash is not an electronic signature.

### Focused isolated amendment checks

When the preserved demo occupies port 8080, keep all reviewed API/Keycloak/nginx
origins unchanged and publish the dedicated project's portal only on 18080. The
optional proxy binds only `127.0.0.1:18082`; it accepts HTTP and Playwright HTTP
CONNECT only for `localhost:8080` and `127.0.0.1:8080`, forwarding both exclusively
to `127.0.0.1:18080`. It does not forward to the shared demo or arbitrary targets.
Use a current installed Google Chrome. Existing private local `.env` values are
needed; never copy them into evidence or source control.

```sh
export COMPOSE_PROJECT_NAME=aliss31-rehearsal-20261001
# Use installed standalone docker-compose if docker compose is unavailable.
docker-compose --env-file deploy/local/.env -f deploy/local/compose.yml \
  -f tests/security/reporting-isolated.compose.yml -p "$COMPOSE_PROJECT_NAME" up -d --build
python3 tests/security/seed-reporting-runtime.py
# Keep running in a separate terminal; stop with Ctrl-C when review is finished.
node tests/security/reporting-proxy.mjs
```

In another terminal from the same checkout:

```sh
COMPOSE_PROJECT_NAME=aliss31-rehearsal-20261001 node tests/security/reporting-migration.mjs
COMPOSE_PROJECT_NAME=aliss31-rehearsal-20261001 REPORT_PROXY=http://127.0.0.1:18082 \
  node tests/security/reporting-api.mjs
```

The migration script creates and drops only its own disposable database within
the explicitly named dedicated project. The API script retains synthetic cases
and final history there. No existing demo reset or volume deletion is required.
After review, stop only this dedicated project without `--volumes`:

```sh
docker-compose --env-file deploy/local/.env -f deploy/local/compose.yml \
  -f tests/security/reporting-isolated.compose.yml -p aliss31-rehearsal-20261001 down
```

These are Developer boundary checks. Independent QAS, selected-version Chrome
print verification and human demo acceptance remain separate evidence.
