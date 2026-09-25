# Stage 1 browser smoke testing

## Temporary Chrome-only coverage

[Initial user-demo delivery policy](../TEMPORARY-DEMO-POLICY.md) is active from
2026-09-25 until the first external-user demo. Use installed Google Chrome for
every browser check and manual demo. Playwright selects channel `chrome`;
Firefox, WebKit and native Safari checks are deferred.

A human manual Chrome demo is sufficient for acceptance. Automated checks are
optional focused tools for a concrete changed behavior or critical defect, not
a full regression gate. CI triggers are disabled; do not replace them with full
local suites. Preserve historical failures and report deferred checks honestly.

## Focused commands when needed

Install the pinned Node dependencies and use an existing Chrome installation:

```sh
npm ci --prefix apps/portal-web
# Only if Google Chrome is absent, install it using the usual host process
# or, where permitted:
# cd apps/portal-web && npx playwright install chrome
npm run test:e2e --prefix apps/portal-web -- e2e/login-smoke.spec.ts --project=chrome --workers=1
```

Run only the relevant spec for the current change. Do not execute every runbook
command by default. Keep sanitized output; no traces, screenshots, videos,
credentials or authenticated network archives. Do not weaken authorization,
Origin/antiforgery or data-integrity checks to hide a failure.

## Manual demo evidence

Record commit, Chrome/macOS versions, tester, the demonstrated user journey,
observed results and remaining limitations. The human decides acceptance through
the existing Manual Demo policy. No Safari evidence is required in this period.

## Restoration

The coordinator restores CI triggers and browser coverage immediately after
the first external-user demo using the checklist in the temporary policy.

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
