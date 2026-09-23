# Issue 13 login remediation — Developer evidence

Workflow: Tier 2 / assurance-review. Synthetic local POC only. No push, merge,
deployment, issue closure, native Safari automation or host permission changes.
Authorization: issue comment5791141486; accepted architecture5791202259 and
Security5791241424. This is Developer evidence, not independent approval.

## Changes and intermediate findings

- Final-properties reference state binds formatter purpose and login/logout kind,
  snapshots protected properties, reserves64 slots for5 minutes, finalizes once,
  consumes atomically, and retains framework correlation/nonce/PKCE validation.
- Literal OIDC claims, interactive `prompt=login`, fixed configured callbacks,
  exact trusted IdP form destination and mutually exclusive Vite Origin profile.
- Local logout revocation precedes capacity/upstream operations. Runtime exposed
  missing client_id when identity tokens are intentionally not saved; the fixed
  configured public client identifier now permits Keycloak logout confirmation.
- Actual server401 now clears prior-user state immediately and reboots CSRF.
  Payload-free in-memory BroadcastChannel hints mask/revalidate other tabs;
  no session identifiers, credentials or workflow data appear in notifications.
- Retained data exposed missing pagination after25 items; legitimate Load more
  uses existing protected identity-bound cursors without resetting stored data.

## Image provenance and build limitation

The normal command failed because the Colima Docker daemon could not resolve
registry-1.docker.io while resolving pinned Node/nginx base images:

```sh
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml up --build -d api portal
```

No clean canonical Docker build PASS is claimed. Local runtime verification used
fresh framework-dependent `linux-arm64` artifacts and fresh portal assets on
existing exact LinuxARM64 runtime images, clearing previous application contents.
The retained [fallback script](rebuild-cached.sh) reproduces this local-only path;
its requirement for already cached images is a limitation, not a deployment path.

Cached API base: `sha256:06f3c1a9ce2727956e418a2e1232da5a31efbdc35f511c174a29b0baf86df049`.
Cached portal base: `sha256:3a1e6c686e081f7d2e8d296b2c86a8af30727a5703f88235261fbbd8e251097d`.
Corrected API image: `sha256:29f2fa62786e38cc907d892a7149e3cc69002da4abb4d679ad31b4c9cc621f2c`.
Corrected portal image: `sha256:f2fb564f66264e626828e4fc21461761c0b652e9735eca3059522d24f26d383b`.
All four inspected as `linux/arm64`. API artifact SHA256:
`ddbfee8b126049630505876875b229a7e639fa69e13f5abe2aa5804981b8f3ab`.

```sh
dotnet publish services/case-api/src/Aliss.CaseApi/Aliss.CaseApi.fsproj -c Release -r linux-arm64 --self-contained false -o /tmp/aliss13-linux-publish
npm run build --prefix apps/portal-web
docker compose --env-file deploy/local/.env -f deploy/local/compose.yml -f docs/evidence/issue-13-login/compose.cached.yml up --no-build -d api portal
```

## Browser instrumentation limits

WebKit omits intermediate302 response metadata and callback Cookie headers from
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
  Playwright omitted intermediate302 metadata; corrected observable assertions.
- First complete42 run:15passed,15failed,12skipped. Nine callback-interception
  harness failures, three real logout failures and three dependent lifecycle
  failures. Removed unnecessary serial dependencies; kept every acceptance test.
- Second42 run:26passed,14failed,2timedOut,0skipped. Remaining issues included
  actual multitab/pagination gaps and cross-engine redirect/confirmation harness
  assumptions. Source and harness corrections above address these findings.
- First disruptive9 run:6passed (restart3,capacity3),3failed due cookie inspection
  filtering Keycloak cookies at root rather than realm path. The exact session
  cookie assertion was retained and corrected to its actual path.
- Initial outage rerun stalled in browser navigation/response observation and
  was interrupted. Bounded same-cookie CSRF logout and explicit upstream502/503/504
  verification replaced that metadata dependency; native logout remains covered.
- Local unit authoring caught F# argument syntax and TypeScript formatting/type
  issues; fixes preceded final gates. Source logs contain no secrets or protocol
  values. No HAR, trace, video or authenticated screenshots retained.

## Confirmed privacy finding during remediation

The initial successful-protocol log gate failed3/3. Fixed-category diagnostics
proved one historical Keycloak `org.keycloak.events` WARN `LOGIN_ERROR` /
`user_not_found` record at2026-09-23 08:15:40 contained the exact48-character local
synthetic demo password as a substring. API, portal, PostgreSQL and migrate logs
had zero matches. Fresh code/state/nonce/PKCE/cookie/StudyUID canaries were clean;
password was the only matching category. No matching line/value was emitted.
This remains a historical FAIL, not a passing scan after excluding old logs.
Focused Security consultation required raw event-category suppression only,
retained operational/business audit logs, explicit fake-username failure testing,
and rotation/reseed of the exposed ignored local credential after timed expiry.
