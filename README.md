# aliss

Engineering proof of concept for a browser-based plain X-ray workflow.

The synthetic browser case workflow lives in `apps/portal-web` and
`services/case-api`. See the [local browser runbook](docs/runbooks/browser-portal.md)
for its exact loopback topology, checks, and named-volume reset.
The [basic reporting demo](docs/runbooks/basic-reporting.md) connects approved
browser upload, assignment, viewing, draft reporting and clinic access to a final
report in a dedicated local environment.

## Intended components

- React and TypeScript portal
- OHIF browser DICOM viewer
- F# on ASP.NET Core for case workflow and authorization
- PostgreSQL for business data
- Orthanc for local DICOMweb development
- Keycloak for local OIDC and role testing
- Docker Compose for a reproducible macOS development environment

Only approved, de-identified CR/DX studies belong in `fixtures/xray/approved`.
Do not commit patient data, credentials, generated reports, database volumes, or
runtime logs.

## Repository map

- `apps/portal-web`: clinic and radiologist web workflow
- `apps/viewer-ohif`: OHIF configuration, modes, and extensions
- `apps/uploader-desktop`: optional future desktop uploader
- `services/case-api`: F# backend deployable, including its internal projects
  and service-local tests
- `contracts/openapi`: stable API contracts used to generate clients
- `deploy/local`: local containers and service configuration
- `fixtures/xray`: controlled de-identified test fixtures and manifests
- `tests`: cross-component end-to-end, browser, and security tests only
- `security`: threat models, control mappings, and scan policy
- `docs`: decisions, runbooks, and POC evidence
- `scripts`: repository-level development and verification commands

Do not create a generic root `src/` directory. The case service's source and
tests belong under `services/case-api/src` and `services/case-api/tests`.
See [Repository layout](docs/REPOSITORY-LAYOUT.md) for the canonical tree and
placement rules.

Application projects and container definitions should be generated in focused
follow-up changes so each scaffold is reviewable.

## Development workflow

Aliss uses a risk-tiered prototype flow rather than full SAFe during Stage 1:

- `$prototype-loop` for rapid Tier 0 and Tier 1 learning.
- `$assurance-review` for Tier 2 security, privacy, DICOM, and persistence work.
- `$release-readiness` for Tier 3 milestones and promotion boundaries.

See [Risk-tiered prototype workflow](docs/DEVELOPMENT-WORKFLOW.md) for agent roles,
risk classification, evidence, and example prompts.
