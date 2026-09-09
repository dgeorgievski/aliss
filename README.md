# aliss

Engineering proof of concept for a browser-based plain X-ray workflow.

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
- `services/case-api`: ASP.NET Core HTTP boundary
- `services/domain`: functional F# domain model and transitions
- `services/infrastructure`: database, identity, DICOMweb, and audit adapters
- `contracts`: OpenAPI and event contracts
- `deploy/local`: local containers and service configuration
- `fixtures/xray`: controlled de-identified test fixtures and manifests
- `tests`: cross-component integration, browser, and security tests
- `security`: threat models, control mappings, and scan policy
- `docs`: decisions, runbooks, and POC evidence

Application projects and container definitions should be generated in focused
follow-up changes so each scaffold is reviewable.

## Development workflow

Aliss uses a risk-tiered prototype flow rather than full SAFe during Stage 1:

- `$prototype-loop` for rapid Tier 0 and Tier 1 learning.
- `$assurance-review` for Tier 2 security, privacy, DICOM, and persistence work.
- `$release-readiness` for Tier 3 milestones and promotion boundaries.

See [Risk-tiered prototype workflow](docs/DEVELOPMENT-WORKFLOW.md) for agent roles,
risk classification, evidence, and example prompts.
