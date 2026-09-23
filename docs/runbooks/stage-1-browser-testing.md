# Stage 1 browser smoke testing

## Accepted browser coverage

For the local synthetic Stage 1 POC, use the repository-pinned Playwright
Chromium, Firefox, and WebKit builds for automated browser verification.
Chromium is the fast development smoke target; all three engines must pass the
required cross-browser suite before claiming automated browser acceptance.

Native Safari automation is deferred while host permissions prevent enabling
safaridriver. Do not request system permission changes or enable the driver as
a prerequisite to development or automated QAS. Playwright WebKit evidence must
be labeled WebKit, not native Safari.

Retain a manual native Safari smoke: login, Clinic User creation, Dispatcher
assignment, assigned Radiologist retrieval, logout, and Back navigation with no
prior-user content. Record commit, macOS/Safari versions, steps, observed results,
and tester. If it cannot be completed, report it as outstanding; do not mark it
passed or claim Safari compatibility. It does not block login remediation or
automated QAS. Resolve outstanding acceptance evidence before Demo under the
normal workflow; the human alone decides the exit from Demo.

This decision changes the browser test mechanism only. It does not waive
authentication, authorization, CSRF, session lifecycle, concurrency, or logging
checks. Apply it to issue #13 acceptance criteria, its portal runbook and ADR,
and subsequent checkpoints; retain historical checkpoints unchanged.

## Commands

On the portal implementation branch, if installation is needed:

```bash
cd apps/portal-web
npm ci
npx playwright install chromium firefox webkit
```

From repository root with the documented local Compose stack and synthetic
identities ready:

```bash
npm run test:e2e --prefix apps/portal-web -- e2e/anonymous-security.spec.ts
./scripts/verify-browser-workflow.sh
```

The portal implementation and second script were local/unpushed at the source
checkpoint; these commands are not claimed to exist on the documentation
baseline. Keep existing sanitized output settings; do not capture credentials,
cookies, protocol values, Study UIDs, or authenticated network archives.
Do not weaken assertions, skip failing tests, or increase timeouts merely to
hide login failures.

## User-reported evidence, 2026-09-23

Source: user terminal excerpts in the coordinating ChatGPT conversation.
These were not independently executed by this documentation task, and the
user did not supply the exact commit for this rerun.

- Anonymous suite: Chromium, Firefox, and WebKit each passed; 3/3 in 2.8 seconds.
- Authenticated/lifecycle suite: 12 tests scheduled with one worker. The supplied
  excerpt shows two Chromium failures at 30 seconds and one test not run.
  It does not establish the final suite totals or results for other engines.
- No successful authenticated workflow or manual Safari result is established.

Earlier Developer evidence and suspected causes:
https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5790719188

Coordinator handoff:
https://github.com/dgeorgievski/aliss/issues/13#issuecomment-5790731431

The timeouts alone do not prove a root cause. Reproduce and diagnose the current
checkout before attributing new failures to the previously identified CSP/OIDC
defects.
