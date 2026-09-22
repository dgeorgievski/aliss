# Local environment

This directory contains the Stage 1 browser workflow environment for Apple
Silicon macOS: the React portal edge, Keycloak, PostgreSQL, and the F# case API.
The accepted browser workflow does not include Orthanc, OHIF, or DICOM data.

Pin container image versions and verify `linux/arm64` support before adding them.
Do not commit container volumes or credentials.

Use [the browser portal runbook](../../docs/runbooks/browser-portal.md). One edge
listener on `127.0.0.1:8080` routes the exact portal authority
`127.0.0.1:8080` and the exact Keycloak authority `localhost:8080`. Keycloak,
the API, and PostgreSQL have no host ports.
