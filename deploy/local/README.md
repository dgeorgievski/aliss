# Local environment

This directory contains the Stage 1 browser workflow environment for Apple
Silicon macOS: the React portal edge, Keycloak, PostgreSQL, and the F# case API.
The accepted browser workflow does not include Orthanc, OHIF, or DICOM data.

Pin container image versions and verify `linux/arm64` support before adding them.
Do not commit container volumes or credentials.

Use [the browser portal runbook](../../docs/runbooks/browser-portal.md). The exact
origins are `http://127.0.0.1:8080` and `http://127.0.0.2:8081`; `localhost` is
intentionally unsupported.
