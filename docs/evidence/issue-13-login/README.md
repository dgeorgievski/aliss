# Issue 13 login remediation — Developer evidence

Workflow: Tier 2 / assurance-review. Synthetic local POC only. The human paused
implementation and testing, then separately authorized committing and pushing
the preserved work. No remote merge, deployment, issue closure, native Safari
automation or host permission changes were performed.
Authorization: issue comment 5791141486; accepted architecture 5791202259 and
Security 5791241424. This is Developer evidence, not independent approval.

## Changes and intermediate findings

- Final-properties reference state binds formatter purpose and login/logout kind,
  snapshots protected properties, reserves 64 slots for 5 minutes, finalizes once,
  consumes atomically, and retains framework correlation/nonce/PKCE validation.
- Literal OIDC claims, interactive `prompt=login`, fixed configured callbacks,
  exact trusted IdP form destination and mutually exclusive Vite Origin profile.
- Local logout revocation precedes capacity/upstream operations. Runtime exposed
  missing client_id when identity tokens are intentionally not saved; the fixed
  configured public client identifier now permits Keycloak logout confirmation.
- Actual server 401 now clears prior-user state immediately and reboots CSRF.
  Payload-free in-memory BroadcastChannel hints mask/revalidate other tabs;
  no session identifiers, credentials or workflow data appear in notifications.
- Retained data exposed missing pagination after 25 items; legitimate Load more
  uses existing protected identity-bound cursors without resetting stored data.

## Image provenance and canonical build

The normal command failed because the Colima Docker daemon could not resolve
registry-1.docker.io while resolving pinned Node/nginx base images:

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d api portal
```

A later build-only retry at source `706bcf11d4d7917947015b02b8393b453be332c1`
passed: `docker compose --env-file deploy/local/.env -f deploy/local/compose.yml build api portal`.
Canonical images: API `sha256:507789606ff01cce7d76cc6257b43910bf3645abf9e0a2775e6b101a0af79e0e`,
portal `sha256:111491c2dec48441041f67743185d03c8dc6e66a5ff2b2b50a98a8e6ff420997`;
both Linux ARM64. The build did not replace running containers. Runtime verification used
fresh framework-dependent `linux-arm64` artifacts and fresh portal assets on
existing exact Linux ARM64 runtime images, clearing previous application contents.
The retained [fallback script](rebuild-cached.sh) reproduces this local-only path;
its requirement for already cached images is a limitation, not a deployment path.

Cached API base: `sha256:06f3c1a9ce2727956e418a2e1232da5a31efbdc35f511c174a29b0baf86df049`.
Cached portal base: `sha256:3a1e6c686e081f7d2e8d296b2c86a8af30727a5703f88235261fbbd8e251097d`.
Corrected API image: `sha256:29f2fa62786e38cc907d892a7149e3cc69002da4abb4d679ad31b4c9cc621f2c`.
Corrected portal image: `sha256:c5da75d05ed3635373f32d941061c5f1a3298e7b299b6524a805fffc3fd0f63d`.
Portal asset `index-C9xlLd9C.js` SHA256: `2c132e96d461fb374f6ad7ed0321cd93a3d09d8e714f93d0047b9db8d2a621b6`.
All images inspected as `linux/arm64`. API artifact SHA256:
`ddbfee8b126049630505876875b229a7e639fa69e13f5abe2aa5804981b8f3ab`.

```sh
dotnet publish services/case-api/src/Aliss.CaseApi/Aliss.CaseApi.fsproj -c Release -r linux-arm64 --self-contained false -o /tmp/aliss13-linux-publish
npm run build --prefix apps/portal-web
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml -f docs/evidence/issue-13-login/compose.cached.yml up --no-build -d api portal
```

## Browser instrumentation limits

WebKit omits intermediate 302 response metadata and callback Cookie headers from
Playwright in this environment. Tests explicitly count those omissions. Separate
HTTP challenges/callbacks verify redirect policies; callback-time browser cookie
jars plus successful framework authentication verify correlation/nonce presence
and acceptance. Do not describe that fallback as directly observed wire headers.
Actual native login, credentials, authenticated workflow and logout still run in
all three engines. Tampered callback negatives use real IdP authorization codes
with exactly one invalidated control via the same browser context HTTP client;
that avoids engine-specific redirect interception gaps without mocking success.

Headless bringToFront produced no visibilitychange events; tabs remained visible
on all engines. Cross-tab acceptance exercises actual simultaneous visible tabs
through memory-only notifications. History tests record actual pageshow.persisted;
false is not proof of BFCache restoration. Native Safari is separately BLOCKED
by explicit human instruction; WebKit is not native Safari evidence.

## Intermediate failures retained

- Baseline login fixed: Chromium/Firefox first passed; WebKit timed out because
  Playwright omitted intermediate 302 metadata; corrected observable assertions.
- First complete 42-test run: 15 passed, 15 failed, 12 skipped. Nine callback-interception
  harness failures, three real logout failures and three dependent lifecycle
  failures. Removed unnecessary serial dependencies; kept every acceptance test.
- Second 42-test run: 26 passed, 14 failed, 2 timed out, 0 skipped. Remaining issues included
  actual multitab/pagination gaps and cross-engine redirect/confirmation harness
  assumptions. Source and harness corrections above address these findings.
- First disruptive 9-test run: 6 passed (restart 3, capacity 3), 3 failed due cookie inspection
  filtering Keycloak cookies at root rather than realm path. The exact session
  cookie assertion was retained and corrected to its actual path.
- Initial outage rerun stalled in browser navigation/response observation and
  was interrupted. Bounded same-cookie CSRF logout and explicit upstream 502/503/504
  verification replaced that metadata dependency; native logout remains covered.
- Local unit authoring caught F# argument syntax and TypeScript formatting/type
  issues; fixes preceded final gates. Retained source/test artifacts do not include secret or protocol
  values; the separately recorded service-log failure below remains FAIL. No HAR, trace, video or authenticated screenshots retained.

## Confirmed privacy finding during remediation

The initial successful-protocol log gate failed 3/3. Fixed-category diagnostics
proved one historical Keycloak `org.keycloak.events` WARN `LOGIN_ERROR` /
`user_not_found` record at 2026-09-23 08:15:40 contained the exact 48-character local
synthetic demo password as a substring. API, portal, PostgreSQL and migrate logs
had zero matches. Fresh code/state/nonce/PKCE/cookie/StudyUID canaries were clean;
password was the only matching category. No matching line/value was emitted.
This remains a historical FAIL, not a passing scan after excluding old logs.
Focused Security consultation required raw event-category suppression only,
retained operational/business audit logs, explicit fake-username failure testing,
and rotation/reseed of the exposed ignored local credential after timed expiry.


The focused consultation is persisted at [Security checkpoint 5791725522](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5791725522).
`KC_LOG_LEVEL=INFO,org.keycloak.events:off` suppresses only the raw event category;
root operational logs and transactional F# business audit remain enabled. After
the first genuine expiry run finished, ordinary local container recreation
applied the setting. Historical failure evidence remains above; no log truncation
or database reset was performed. The ignored synthetic demo password was rotated
and reseeded without printing either value; old rejection and new acceptance
were verified as booleans. The other ignored settings were preserved.

The pre-correction Keycloak container was
`86442c13f01440fd95e1342378478ec2f7985d71675d7bf210b6a2ddaf1e3754`
(created `2026-09-22T19:14:16.332313878Z`). Its replacement was
`9454a6c6d029795358f2238984d6ab604bb24476c2b4edac09a4f3131632c5a0`
(created `2026-09-23T08:47:18.49085654Z`), retaining Keycloak image
`sha256:dc0f6a6c61f4170f154b6dd89dfc160c839fd24989d2c798af2a7072498bfbac`.
Fresh privacy checks require nonempty logs from each of API, portal, Keycloak,
PostgreSQL and migrate, plus nonempty sanitized test output. Exact successful
protocol, cookie, credential and generated synthetic Study UID canaries and a
deliberately rejected fake username/password are checked only in memory/stdin.
No matching values or lines are emitted.

## Serialized bootstrap correction

Retained Vite initially produced intermittent login POST 403 responses (full
workflow 19/21 and negatives/history 22/24). A bounded probe reproduced one 403
in five runs. That status alone did not distinguish Origin from antiforgery
rejection. A deterministic unit regression separately proved that overlapping
initial/pageshow refreshes issued two anonymous session requests, permitting
out-of-order antiforgery cookie writes. Application commit
`a9e3d3a737035a95a8e5aea44a249610fad1017d` serializes and coalesces HTTP refreshes,
not merely React updates, while retaining masking and stale-result rejection.
The regression failed before the correction and passed afterward. All 42 portal
unit tests pass. Fresh Vite smoke 3/3, workflow/lifecycle 21/21,
negative/history 24/24 and privacy 6/6 pass at repository target
`706bcf11d4d7917947015b02b8393b453be332c1`; no failed, timed-out or skipped tests.

## Reproduction commands and observed gates

Run from the repository root. Browser commands read only the ignored local
synthetic credential; never print it. Host: Apple Silicon macOS 26.6.2, Node
24.4.1/npm 11.19.0, .NET SDK 10.0.203; Playwright 1.63.0. The canonical build
passed; the exact running images above used the retained fallback build path.

```sh
make portal-check
make backend-check
npm audit --prefix apps/portal-web
npm audit --omit=dev --prefix apps/portal-web
dotnet list services/case-api/src/Aliss.CaseApi/Aliss.CaseApi.fsproj package --vulnerable --include-transitive
./scripts/verify-local-topology.sh
./scripts/verify-browser-security.sh
./scripts/verify-case-workflow.sh
./scripts/scan-local-logs.sh
ALISS_ACTIVE_PORTAL_ORIGIN=http://127.0.0.1:8080 ./scripts/verify-vite-boundary.sh
```

Portal format/lint/type/build and 42 unit tests PASS; backend format/build and
54 tests PASS. Both npm audits and transitive .NET vulnerability scan report
no known vulnerabilities. Browser-security, topology and inactive Vite Origin
boundary gates PASS. Bearer workflow PASS including both tenants, roles,
validation, sequential/concurrent duplicates, stale-version conflict, assignment
isolation and transactional audit counts. It runs alone while no browser suite
mutates business rows. Its first-page assumption was corrected to follow bounded
server-protected cursors, preserving all authorization and concurrency assertions.
Migration idempotence also passed without data reset.

```sh
export ALISS_DEMO_PASSWORD=$(sed -n 's/^ALISS_DEMO_PASSWORD=//p' deploy/local/.env)
npm run test:e2e --prefix apps/portal-web -- e2e/login-smoke.spec.ts --workers=1
./scripts/verify-browser-workflow.sh
npm run test:e2e --prefix apps/portal-web -- e2e/auth-negatives.spec.ts e2e/actual-bfcache.spec.ts --workers=1
ALISS_LIFECYCLE_HOOK="$PWD/scripts/browser-lifecycle-hook.sh" npm run test:e2e --prefix apps/portal-web -- e2e/infrastructure-lifecycle.spec.ts e2e/state-capacity.spec.ts --workers=1
npm run test:e2e --prefix apps/portal-web -- e2e/fixed-expiry.spec.ts --workers=3
ALISS_TEST_LOG=/tmp/aliss13-default-privacy-final.log ALISS_PROTOCOL_LOG_SCANNER="$PWD/scripts/scan-browser-canaries.py" npm run test:e2e --prefix apps/portal-web -- e2e/protocol-log-privacy.spec.ts e2e/anonymous-security.spec.ts --workers=1 > /tmp/aliss13-default-privacy-final.log 2>&1
```

Infrastructure/capacity PASS 9/9 on the corrected backend and fresh logging
configuration: genuine pending code/state and existing ticket fail after restart;
IdP outage logout revokes locally; surviving IdP identity requires an interactive
password and explicit identity restart; 64 shared slots enforce capacity and
full-capacity logout still revokes locally. These disruptive checks must not
run during the real 900-second expiry test. Final default smoke PASS 3/3;
privacy plus anonymous security PASS 9/9.

Vite is exercised separately, with the override selecting 5173 as the sole
active portal Origin, canonical upstream Host and unchanged browser Origin:

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml -f docs/evidence/issue-13-login/compose.cached.yml -f deploy/local/compose.vite.yml up --no-build --no-deps -d api
npm run dev --prefix apps/portal-web
ALISS_PORTAL_ORIGIN=http://127.0.0.1:5173 ./scripts/verify-browser-workflow.sh
ALISS_ACTIVE_PORTAL_ORIGIN=http://127.0.0.1:5173 ./scripts/verify-vite-boundary.sh
```

The other browser commands above use the same `ALISS_PORTAL_ORIGIN` prefix for
Vite. Restore the default profile before default tests. Local shutdown uses
`docker compose --env-file deploy/local/.env -f deploy/local/compose.yml down`
without deleting volumes. No reset is required; retained synthetic records are
paged through normally.


## Human pause checkpoint, 2026-09-23

Implementation and testing are **PAUSED BY HUMAN**. The subsequent instruction
to commit and push preserved changes does not resume the assurance workflow.
The implementation/test target is `706bcf11d4d7917947015b02b8393b453be332c1`;
this evidence-only update does not claim fresh runtime verification.

- Default profile: login smoke 3/3, auth-negative/history suite 24/24, and
  privacy/anonymous suite 9/9 passed. Workflow/lifecycle remained **20/21 passed,
  one WebKit native Back timeout**. Independent QAS consultation reproduced that
  failure; no prior-user form disclosure was observed. The metadata-observer
  hypothesis was not reproducible and is not an established cause.
- Final-target real 15-minute expiry run was stopped on the human pause with
  exit 130: **three interrupted; zero passed, failed, timed out or skipped**.
  No final-target expiry pass is claimed. The earlier completed 3/3 timed run
  preceded later frontend changes and remains attributed to its earlier target.
- The final bearer verifier had completed successfully before the pause:
  `/tmp/aliss13-bearer-final-target.log`, exit 0, including concurrency, audit,
  isolation and log checks. No new verification was started after the pause.
- Full independent QAS and required post-remediation Security verification have
  not begun. Diagnostic consultations are not their substitutes.
- Native Safari remains separately BLOCKED by the human's explicit instruction.
- Project state remains Building / Developer, Tier 2 / assurance-review, with
  Outcome unset. Resume requires a new explicit human instruction.

Next action after resume: diagnose the default-profile WebKit logout/Back
failure without weakening security headers or assertions, complete the final
expiry evidence, then persist the complete Developer checkpoint before full
independent QAS and post-remediation Security verification. Preserve valid
completed evidence and the historical privacy failure/remediation record.


## Authorized resume: native Back evidence correction

The [human amendment](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5793787759)
resumed the bounded workflow after the preserved pause, with a hard deadline of
2026-09-23 12:11:08 UTC. Test correction commit
`8c1eb819e568fc23337fa64e98c5b10ad573be7c` changes only lifecycle assertions and
one fixed sanitized reporter marker. Application remains
`a9e3d3a737035a95a8e5aea44a249610fad1017d`; no security header, timeout, session
control, backend, frontend, dependency or data change was made during resume.

Two minimal sanitized probes established actual native Back traversal:

```text
before Back: logout callback 302 -> configured /signed-out
actual history.back()
after Back: main-frame IdP request -> SAME completed callback 302 -> configured /error
new document: false; additional trusted document event: false
server session authenticated: false; displayed prior form/status counts: 0/0
```

Only callback URL equality is compared in memory; no URL/query/token value is
printed or retained. Default WebKit traverses the consumed logout callback and
its replay is rejected, while the signed-out document remains displayed. The
specific engine reason for not committing a new document is unproven. The old
test incorrectly required a new pageshow/popstate for this observed path;
metadata-removal experiments were inconclusive and did not justify the fix.

The corrected test requires either a trusted document/history event or, only in
WebKit, an actual main-frame navigation after Back of that exact consumed callback
with its observed generic rejection. Both paths require a real anonymous server
session and zero displayed prior form/status elements. Direct locator counts
inspect the displayed document without Playwright's assertion protocol waiting
for a pending navigation commit. No timeout is swallowed. Separate genuine
full-document history restoration and BFCache-attempt tests are unchanged.

Developer results: focused all-three 3/3 PASS; WebKit repeat 3/3 PASS; complete
workflow/lifecycle 21/21 PASS; security negatives, separate actual history and
successful/failed-input privacy 30/30 PASS, all zero failures/timeouts/skips.
An intermediate candidate passed two engines but failed WebKit's auto-waiting
locator assertion; its failure is retained in `/tmp/aliss13-resume-focused.log`.
Final logs: `/tmp/aliss13-resume-focused2.log`,
`/tmp/aliss13-resume-webkit-repeat.log`, `/tmp/aliss13-resume-workflow.log`,
`/tmp/aliss13-resume-negative-privacy.log`. E2E ESLint, TypeScript and Prettier
checks all PASS. These are Developer results pending independent QAS judgment
of the corrected evidence and focused post-remediation Security confirmation.

Unchanged application/configuration makes the previous exact Origin/CSRF,
state/capacity/restart, bearer/concurrency/audit, portal/backend, topology,
canonical build and dependency evidence above applicable. The shared history
assertion needs only a focused Vite regression, not a repeated unaffected matrix.
The interrupted pre-pause final timer remains interrupted; a new actual 900-second
run started after resume on the unchanged recorded runtime.


The resumed genuine expiry completed **3/3 PASS**: command log created
2026-09-23T11:13:16Z, completion approximately 11:28:25Z. All engines remained
authenticated near 900 seconds under 10-second activity, expired within the
925-second bound, received a real mutation 401 and cleared the prior form. No
shortened lifetime, clock simulation, cookie deletion or restart substituted.
`/tmp/aliss13-resumed-expiry.log` records zero failures/timeouts/skips.

Start and end container identities/timestamps matched exactly:
API `3a24780f89bf647e78032c98d3f465eb7261b14a2b4bb95e323d72ace90f1159`,
created `2026-09-23T10:38:31.956338411Z`, started `10:38:32.279376428Z`;
portal `c8a7c018905063cb8b813f2a100b3acc7a9b44baf9a9e7d9416df4952dd577cd`,
created `2026-09-23T10:38:32.107883833Z`, started `10:38:37.968768624Z`.
Images and actual container DLL/asset SHA256 readbacks match the provenance above.
Effective nonsecret configuration: Development; PortalOrigin http://127.0.0.1:8080;
KeycloakOrigin http://localhost:8080; public issuer http://localhost:8080/realms/aliss;
internal issuer http://keycloak:8080/realms/aliss; client aliss-portal-bff.

Only after completed timing, the Vite override was selected and this affected
shared test ran: `ALISS_PORTAL_ORIGIN=http://127.0.0.1:5173 npm run test:e2e
--prefix apps/portal-web -- e2e/session-lifecycle.spec.ts --grep 'refresh and logout'
--workers=1` with the existing ignored synthetic credential environment.
Result **3/3 PASS**, no failures/timeouts/skips,
`/tmp/aliss13-resume-vite-history.log`. No full unaffected Vite matrix rerun.
Default restoration recreates the API container with the same image/config;
it is separate from the unchanged container used during the measured interval.

Restored default API: `3f8e3623b889486c6263196b132aa2c3fc3bbf782c5494115a83a9af5d92f1ff`, created `2026-09-23T11:30:44.602993741Z`, started `11:30:44.774524657Z`; same API image. Portal container/image unchanged.

## Independent review completion, 2026-09-23

The narrowed workflow completed its authorized automated reviews before the
12:11:08 UTC deadline. The reviewed target was
`0c990f81dc35d95b6490439ab9f75ade350c32ff`; this closing documentation update
changes no application, test or runtime input.

- [Developer handoff](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5794058068):
  default workflow 21/21, negative/history/privacy 30/30, genuine stable-runtime
  15-minute expiry 3/3, focused Vite history 3/3, restored-default login 3/3.
- [Independent QAS](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5794130231):
  57/57 browser tests across Chromium, Firefox and WebKit; 42 portal and 54 backend
  tests; browser-security and topology checks passed. A separate probe confirmed
  actual Back traversal of the same consumed callback, generic rejection,
  anonymous session and no prior form/status, supporting the test correction.
- [Focused final Security/Privacy](https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5794213322):
  PASS with no new unresolved product finding. Independently verified narrow
  Keycloak event-category suppression and 2/2 successful/rejected-input privacy
  cases. An initial sandbox run had 0 passes and 2 failures; the approved run passed, as recorded
  in the checkpoint. Historical logging failure remains recorded separately.

QAS and Security distinguish their fresh executions from retained Developer
expiry, Vite, concurrency/audit and infrastructure evidence. No redundant timed
expiry, profile switch or disruptive test was performed by those reviewers.
Accepted Stage 2 deferrals and documented browser instrumentation limits remain.

Project fields verified after final review persistence: **Verifying / Human
owner / Tier 2 / assurance-review**; Outcome unset. Native Safari manual smoke
remains separately **BLOCKED** by human instruction. No browser-support narrowing,
Safari driver attempt, host permission change or Demo advancement occurred.
The next action belongs to the human: decide when to authorize and record that
manual evidence. Automated assurance completion is not complete issue acceptance.

The resumed test and evidence commits remain local. The workflow finished within
its hour, so the conditional timeout push was not invoked. No push, merge,
deployment or issue closure occurred during this resume.
