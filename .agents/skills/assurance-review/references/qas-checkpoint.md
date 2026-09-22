# QAS verification checkpoint

Use this template to persist an independent QAS result as a comment on the
work-item GitHub issue before the next assurance role or human handoff. Replace
every placeholder and remove instructional text before posting.

QAS is read-only. Treat Developer-reported results as assertions until they are
independently reproduced against the immutable target commit. Report observed
results, not intended behavior. Do not include PHI, credentials, tokens, private
keys, unsafe logs, or regulatory, diagnostic, production, or release-readiness
claims.

## Checkpoint

**Workflow:** `$assurance-review`  
**Role:** QAS  
**Issue:** <issue number and link>  
**Developer checkpoint:** <comment link>  
**Pull request:** <link or None>  
**Target branch:** <branch>  
**Target commit:** <full immutable commit SHA>  
**Verification environment:** <OS, architecture, runtime, Docker, browser, and other material versions>  
**Result:** <PASS, FAIL, or BLOCKED>

### Independent conclusion

<Concise conclusion stating whether the acceptance criteria were independently
reproduced, the highest-impact finding, and whether the work may proceed.>

### Baseline and independence

- **Target commit confirmed:** <full SHA and how confirmed>
- **Developer evidence treated as input:** <checkpoint and artifacts inspected>
- **Independent commands executed:** <Yes or No; explain any limitation>
- **Implementation modified by QAS:** No
- **Working tree before verification:** <clean or exact pre-existing changes>
- **Working tree after verification:** <clean or exact generated artifacts>

If verification required an implementation change, stop, report `FAIL`, and
return the item to the Developer. QAS must not repair and approve the same change.

### Acceptance-criteria verification

| Acceptance criterion | Result | Independent evidence | Finding |
| --- | --- | --- | --- |
| <criterion> | <PASS, FAIL, BLOCKED, or NOT RUN> | <exact command, test, response, database observation, or artifact> | <finding ID or None> |

Every issue acceptance criterion must appear exactly once. An accepted Stage 1
risk or deferral must be linked and marked separately; it cannot turn a failed
acceptance criterion into a pass.

### Runtime and reproduction evidence

| Check | Result | Independent observation |
| --- | --- | --- |
| Clean build and focused tests | <status> | <command and result> |
| Docker Compose configuration | <status> | <command and result> |
| Clean-volume startup and health | <status> | <service states and health evidence> |
| Documented seed and smoke workflow | <status> | <command and observed outcome> |
| Documented case workflow | <status> | <successful and denied outcomes> |
| Restart with retained named volume | <status> | <observed persistence behavior> |
| Named-volume-only reset | <status> | <observed clean reinitialization> |
| Host and image architecture | <status> | <architecture evidence> |
| Host port exposure | <status> | <observed bindings> |
| Clean shutdown | <status> | <command and result> |

State `NOT APPLICABLE` with a reason when a check genuinely does not apply.
Do not report an expected result as observed evidence.

### Authorization and isolation matrix

| Scenario | Expected | Observed | Result |
| --- | --- | --- | --- |
| Unauthenticated protected request | <status/shape> | <status/shape> | <result> |
| Clinic User creates same-clinic case | <status/behavior> | <status/behavior> | <result> |
| Dispatcher lists same-clinic assignable cases | <status/behavior> | <status/behavior> | <result> |
| Dispatcher assigns same-clinic eligible radiologist | <status/behavior> | <status/behavior> | <result> |
| Administrator attempts assignment | <status/behavior> | <status/behavior> | <result> |
| Assigned radiologist retrieves case | <status/behavior> | <status/behavior> | <result> |
| Other same-clinic radiologist retrieves case | <status/behavior> | <status/behavior> | <result> |
| Cross-clinic actor lists or retrieves case | <status/behavior> | <status/behavior> | <result> |
| Nonexistent and cross-clinic object responses | <equivalence requirement> | <comparison> | <result> |
| Ineligible assignment target | <status/no mutation> | <status/state> | <result> |
| Client attempts protected-field override | <rejection/ignored fields> | <observed behavior> | <result> |

Add rows for any authorization or tenant boundary affected by the change.

### Validation, state, and failure paths

| Scenario | Expected | Observed | Result |
| --- | --- | --- | --- |
| Invalid input | <contract> | <contract> | <result> |
| Duplicate case/study | <contract> | <contract> | <result> |
| Invalid transition | <contract> | <contract> | <result> |
| Missing precondition | <contract> | <contract> | <result> |
| Malformed precondition | <contract> | <contract> | <result> |
| Stale write | <contract> | <contract> | <result> |
| Dependency unavailable | <safe failure contract> | <contract> | <result> |
| Unexpected persistence data | <safe failure contract> | <contract> | <result> |

Include response status and sanitized error shape. Verify that unexpected
exceptions, SQL details, tokens, claims, or sensitive metadata are not disclosed.

### Concurrency, persistence, and audit

- **Concurrent operation exercised:** <operation and method>
- **Observed winners and rejected writes:** <counts and statuses>
- **Final stored state/version:** <sanitized observation>
- **Tenant predicate verified:** <method and result>
- **Successful mutation audit:** <event counts and transaction evidence>
- **Controlled audit-failure behavior:** <rollback/no-disclosure result, accepted deferral link, or NOT RUN with reason>
- **Duplicate or contradictory audit events:** <result>
- **Migration fresh install:** <result>
- **Migration upgrade:** <result or NOT APPLICABLE with reason>

Do not infer atomicity solely from code inspection when an executable failure
path exists. Clearly label static inspection separately from runtime evidence.

### Regression evidence

| Suite or affected behavior | Command | Result | Count or observation |
| --- | --- | --- | --- |
| <suite/behavior> | <exact command> | <PASS, FAIL, or BLOCKED> | <tests passed/failed/skipped or observation> |

Include focused tests, the applicable repository suite, and regressions around
changed trust boundaries. Confirm tests exercise production paths rather than
reimplementing the logic under test.

### Log and sensitive-data checks

- **Canaries used:** <sanitized identifiers only; never paste tokens>
- **Logs captured from:** <services and time window>
- **Search method:** <command or script with secrets redacted>
- **Study UID/metadata leakage:** <result>
- **Bearer token/credential leakage:** <result>
- **Claim, request-body, or record leakage:** <result>
- **Unsafe exception or SQL leakage:** <result>
- **Evidence limitations:** <limitations or None>

### Findings

| ID | Severity | Acceptance criterion or boundary | Reproduction | Impact | Required owner/action | Status |
| --- | --- | --- | --- | --- | --- | --- |
| <QA-01> | <Critical, High, Medium, Low, or Info> | <criterion/path> | <sanitized steps or command> | <effect> | <owner and correction> | <Open, Accepted, or Resolved elsewhere> |

State `No findings` when appropriate. QAS does not mark a finding resolved
based only on an unverified proposed fix.

### Developer-checkpoint reconciliation

| Developer claim | QAS result | Difference or corroboration |
| --- | --- | --- |
| <claim> | <confirmed, contradicted, or not reproduced> | <evidence> |

Record material discrepancies. Minor differences that do not affect the result
may be summarized together.

### Checks not run

- <check, reason, impact on confidence, and owner; or None>

A required check that could change the acceptance result normally makes the
checkpoint `BLOCKED`, not `PASS`.

### Evidence artifacts

- <persistent link, repository path, CI run, or sanitized attachment; or None>

Do not rely on terminal-only evidence. Do not commit generated evidence unless
the repository instructions require it.

### Accepted risks and Stage 2 deferrals

| Risk or deferral | Authority/link | QAS observation | Trigger for reconsideration |
| --- | --- | --- | --- |
| <risk> | <issue comment or decision link> | <bounded condition independently observed or not verified> | <trigger> |

Distinguish accepted exposure from a verified control.

### Residual risks

- <risk, consequence, evidence limitation, and proposed owner; or None identified>

### Handoff

- **Next owner:** <Security/Privacy Reviewer, Developer, environment owner, or named human>
- **Next action:** <one concrete action>
- **Board recommendation:** <Remain Verifying, Verifying -> Building, or another explicit recommendation>

Result and routing rules:

- `PASS`: every required acceptance criterion passed against the immutable
  target commit, with no open finding that invalidates the Stage 1 outcome. For a
  Tier 2 security-sensitive change, the normal next owner is the
  Security/Privacy Reviewer for post-remediation validation and the item remains
  in `Verifying`.
- `FAIL`: a reproducible product or evidence defect exists. The normal next
  owner is Developer and the board recommendation is `Verifying -> Building`.
- `BLOCKED`: QAS could not obtain evidence that could materially change the
  result. Name the owner who can remove the blocker; do not convert missing
  evidence into a pass.

Do not move the item to `Demo`, change the work-item owner, start the next role,
or hand off to a human until this checkpoint comment is confirmed on the issue.
