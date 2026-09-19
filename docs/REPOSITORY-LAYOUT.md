# Repository layout

This document defines the canonical layout for the Aliss polyglot monorepo. It
is a placement rule for every contributor and agent, including the Developer
role.

## Canonical tree

```text
aliss/
├── apps/
│   ├── portal-web/
│   ├── viewer-ohif/
│   └── uploader-desktop/
├── services/
│   └── case-api/
│       ├── src/
│       │   ├── Aliss.Domain/
│       │   ├── Aliss.Application/
│       │   ├── Aliss.Infrastructure/
│       │   └── Aliss.CaseApi/
│       ├── tests/
│       │   ├── Aliss.Domain.Tests/
│       │   ├── Aliss.Application.Tests/
│       │   └── Aliss.CaseApi.IntegrationTests/
│       └── Aliss.CaseApi.slnx
├── contracts/
│   └── openapi/
│       └── case-api.yaml
├── deploy/
│   └── local/
├── docs/
├── fixtures/
│   └── xray/
├── security/
├── scripts/
└── tests/
```

Directories may be added when their component is introduced. Empty placeholders
are not required.

## Placement rules

### Applications

Put independently runnable user-facing clients under `apps/<application>`.

- `apps/portal-web` owns the React and TypeScript workflow application.
- `apps/viewer-ohif` owns OHIF configuration, modes, and extensions.
- `apps/uploader-desktop` is reserved for an optional future desktop uploader.

Do not place browser or desktop application code inside a backend service.

### Services

Put each independently deployable backend under `services/<service>`. A
service owns its source, service-local tests, solution file, container build
context, and service-specific documentation.

The Stage 1 F# backend is one deployable boundary: `services/case-api`.
`Aliss.Domain`, `Aliss.Application`, `Aliss.Infrastructure`, and
`Aliss.CaseApi` are internal .NET projects within that service. They are not
separate services and must not be placed at `services/domain` or
`services/infrastructure`.

### Tests

Keep tests close to the component they verify:

- Unit and service integration tests for the case API belong in
  `services/case-api/tests`.
- Application-specific tests belong inside the owning directory under `apps`.
- Root `tests/` is reserved for suites that span component boundaries, such as
  Docker Compose end-to-end tests, browser workflows, and repository-wide
  security checks.

### Shared boundaries

- `contracts/` contains public OpenAPI and event contracts, not implementation
  code.
- `deploy/local/` contains Docker Compose and local service configuration.
- `fixtures/xray/` contains only controlled fixtures and their provenance
  manifests.
- `security/` contains threat models, control mappings, and scan policy.
- `scripts/` contains repository-level development and verification commands.
- `docs/` contains decisions, runbooks, workflow guidance, and POC evidence.

## Repository-wide .NET files

The following may live at the repository root because they govern more than one
.NET project or provide a stable developer entry point:

- `global.json`
- `Directory.Build.props`
- `Directory.Packages.props`
- `NuGet.config`
- an optional aggregate `Aliss.slnx`

A root-level solution is an index; it does not make root `src/` or root
service-local tests acceptable.

## Disallowed ambiguous layouts

Do not introduce:

- root `src/`;
- case-api unit or integration tests under root `tests/`;
- `services/domain`, `services/application`, or
  `services/infrastructure`;
- unrelated clients or shared utilities inside `services/case-api`; or
- duplicate implementations retained through compatibility symlinks without a
  documented, time-bounded migration need.

## Moving existing work

If work was scaffolded in root `src/` or `tests/`, move it with `git mv` to
preserve history. In the same change, update every affected:

- solution and project reference;
- Dockerfile build context and `COPY` path;
- Docker Compose path;
- build, test, lint, and coverage command;
- CI workflow and artifact path;
- repository script; and
- README or developer runbook.

After the move, run the service-local build and tests plus any affected
Docker Compose smoke test. Record the commands and results in the Developer
checkpoint before handoff.
