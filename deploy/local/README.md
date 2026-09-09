# Local environment

This directory will hold the Docker Compose environment for Apple Silicon macOS:
the edge proxy, Keycloak, PostgreSQL, Orthanc, the F# API, the React portal, and
the configured OHIF viewer.

Pin container image versions and verify `linux/arm64` support before adding them.
Do not commit container volumes or credentials.
