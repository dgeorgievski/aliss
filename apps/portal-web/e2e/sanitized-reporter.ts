import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";

// Browser failures can contain callback URLs, fill values and DOM content.
// Emit only fixed test titles/status; never serialize errors, steps or attachments.
export default class SanitizedReporter implements Reporter {
  private counts = {
    passed: 0,
    failed: 0,
    timedOut: 0,
    skipped: 0,
    interrupted: 0,
  };
  onTestEnd(test: TestCase, result: TestResult) {
    this.counts[result.status]++;
    console.log(
      `${test.parent.project()?.name ?? "browser"}: ${test.title}: ${result.status}`,
    );
    for (const error of result.errors) {
      if (/ECONNRESET|socket hang up/.test(error.message ?? ""))
        console.log("upload-transport-reset");
      if (error.message?.includes("Download is starting"))
        console.log("navigation-download-content-type");
      if (error.message?.includes("Executable doesn"))
        console.log("browser-executable-missing");
      // Source line numbers help local diagnosis without disclosing any runtime data.
      if (error.location)
        console.log(`failure-source-line: ${error.location.line}`);
      const phase = error.message?.match(
        /Interactive synthetic login failed phase=([a-z-]+)/,
      )?.[1];
      if (
        phase &&
        [
          "bootstrap",
          "login-post-and-idp-redirect",
          "authorization-parameters",
          "interactive-credentials",
          "callback-and-landing",
        ].includes(phase)
      )
        console.log(`login-failure-phase: ${phase}`);
      const source = error.stack?.match(
        /\/e2e\/([a-z-]+\.(?:spec\.)?ts):(\d+):\d+/,
      );
      if (source) console.log(`failure-source: ${source[1]}:${source[2]}`);
    }
  }
  onStdOut(chunk: string | Buffer) {
    const value = chunk.toString().trim();
    if (
      /^imaging-(tools image-count2=true orientation=true navigation=true zoom=true pan=true windowlevel=true|lifecycle (logout-start-clears=true later-request401=true|account-switch-denied=true direct-child-guard=true|history-restored=fresh-runtime))$/.test(
        value,
      ) ||
      /^viewer-csp [a-z-]+ blocked=[a-z-]+$/.test(value) ||
      /^imaging-expiry (started=true real-ticket=true|cleared=true subsequent-request401=true)$/.test(
        value,
      ) ||
      /^imaging-options [a-zA-Z0-9=;,]+$/.test(value) ||
      /^imaging-shape [a-zA-Z0-9/:-]+ keys=[a-zA-Z0-9,]*$/.test(value) ||
      /^viewer-state [a-zA-Z0-9{}:,"/._-]+$/.test(value) ||
      /^viewer-wrapper frames=\d+ cleared=\d+$/.test(value) ||
      /^viewer-(?:error-kind (chunk|undefined|guard|other)|console-kind (csp|missing|other)|resource-failure status=\d{3})$/.test(
        value,
      ) ||
      /^imaging-operation (metadata|frame|other) status=\d{3}$/.test(value) ||
      /^(viewer-page-error|viewer-console-error)$/.test(value) ||
      value ===
        "feasibility rendered=true authorized-metadata=true authorized-pixels=true" ||
      /^history evidence: restored-persisted=(true|false) prior-user-content-cleared=true$/.test(
        value,
      ) ||
      /^redirect diagnostic: unexpected-status=\d{3}$/.test(value) ||
      value ===
        "history evidence: back-navigation=true consumed-logout-rejected=true" ||
      /^history diagnostic: entries=\d+$/.test(value) ||
      /^history diagnostic: native-event=(pageshow|popstate)$/.test(value) ||
      /^privacy evidence: failing-canary-category=(password|username|wrong_password|code|state|nonce|code_challenge|cookie|study)$/.test(
        value,
      ) ||
      /^privacy evidence: scan-failure-source=(service|test|scanner-execution-or-input)$/.test(
        value,
      ) ||
      /^history evidence: no-store-exclusion=(true|false) reason-metadata-available=(true|false)$/.test(
        value,
      ) ||
      /^infra (?:phase: (?:login|bootstrap|logout-post|unavailable-upstream|local-revocation|interactive-relogin)-(?:start|complete)|hook: (?:restart-api|stop-idp|start-idp) (?:start|complete))$/.test(
        value,
      ) ||
      /^cookie evidence: callback-header-unavailable=\d+ callback-jar-present=true server-validated-session=true$/.test(
        value,
      ) ||
      value ===
        "interactive evidence: surviving-session-password-required=true explicit-identity-restart=true" ||
      value ===
        "redirect evidence: intermediate-header-unavailable=true separate-http-policy-probe=required" ||
      value ===
        "fixed-expiry evidence: active-near-900s=true expired-within-bound=true mutation401=true prior-form-cleared=true"
    )
      console.log(value);
  }
  onEnd(result: FullResult) {
    console.log(
      `browser-suite: ${result.status} passed=${this.counts.passed} failed=${this.counts.failed} timedOut=${this.counts.timedOut} skipped=${this.counts.skipped} interrupted=${this.counts.interrupted}`,
    );
  }
  onError() {
    console.error(
      "browser-suite: runner error (sensitive diagnostics suppressed)",
    );
  }
}
