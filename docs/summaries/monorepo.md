For this POC, a monorepo offers faster coordination and reproducibility. A repository per service becomes more attractive later, when components have genuinely independent teams, release cycles, and access boundaries.

## Why a monorepo fits this POC

### 1. One reproducible macOS checkout

The goal is to run the complete POC locally. With a monorepo:

```bash
git clone ...
make bootstrap
```

can build the portal, F# API, OHIF configuration, database migrations, Keycloak realm, Orthanc configuration, and tests from one versioned snapshot.

With multiple repositories, bootstrap must coordinate:

* Repository locations and permissions
* Compatible branches or tags
* Clone/update operations
* Cross-repository credentials
* Correct versions of every component

That coordination logic becomes another system to maintain.

### 2. Atomic cross-component changes

Many POC features cross several boundaries. For example, adding report amendments might change:

* The F# domain model
* PostgreSQL migrations
* OpenAPI specification
* Generated TypeScript client
* React screens
* Audit events
* Integration and browser tests

A monorepo allows all of those changes to land in one commit and one pull request. The repository cannot temporarily represent an incompatible mixture of API and client versions.

With separate repositories, the same change requires coordinated pull requests, release ordering, compatibility windows, and dependency-version updates.

### 3. Easier contract management

The proposed structure puts contracts in one authoritative location:

```text
/contracts/openapi
/contracts/events
```

The TypeScript client can be generated during the build, while the F# API is checked against the same specification.

This makes it easier to enforce:

* No uncommitted generated-code drift
* API compatibility checks
* Schema validation
* Consumer tests
* Coordinated breaking changes

In separate repositories, the OpenAPI contract normally needs its own publishing and versioning pipeline before consumers can use it.

### 4. Simpler integration testing

The most important tests for this POC are system-level:

* A clinic uploads a study.
* A dispatcher assigns it.
* Only the assigned radiologist can retrieve its pixels.
* The report is finalized and amended.
* The entire sequence is auditable.

A monorepo lets CI start one pinned Compose stack and test the exact source revision under review. It also makes failed builds easier to reproduce locally.

With separate repositories, an integration test must choose which versions of every service to assemble. Failures can come from either the code or an incorrect version matrix.

### 5. Centralized security controls

One repository makes it straightforward to apply common controls:

* Secret scanning
* Dependency and container scanning
* SBOM generation
* License policies
* Branch protection
* CODEOWNERS
* Logging rules
* Threat models
* DICOM fixture-admission rules
* CI action pinning

This is particularly useful while the architecture and security baseline are still being established.

### 6. Easier refactoring

POCs are inherently exploratory. Service boundaries, domain ownership, and API shapes are likely to change.

A monorepo makes it less expensive to:

* Move code between projects
* Merge prematurely separated services
* Extract shared test utilities
* Change API contracts
* Rename domain concepts consistently
* Reorganize deployment configuration

Separate repositories create organizational friction around boundaries that may not yet deserve to be permanent.

### 7. Lower administrative overhead

A repository-per-service strategy multiplies:

* Pull-request configuration
* CI workflows
* Dependency-update configuration
* Release automation
* Access controls
* Issue/project configuration
* Security policies
* Repository templates
* Renovation of common build logic

For three developers and a six-week POC, that overhead provides little return.

## Direct comparison

| Criterion                  | Monorepo                                      | Repository per service                    |
| -------------------------- | --------------------------------------------- | ----------------------------------------- |
| Initial setup              | Simpler                                       | More infrastructure required              |
| macOS bootstrap            | One revision and command                      | Must coordinate repositories and versions |
| Cross-stack change         | One atomic PR                                 | Several coordinated PRs                   |
| Contract synchronization   | Direct                                        | Requires published/versioned contracts    |
| Integration tests          | Natural                                       | Requires a version assembly mechanism     |
| Independent deployments    | Supported, with path-based CI                 | Natural                                   |
| Independent team ownership | Adequate through CODEOWNERS                   | Strong isolation                          |
| Access separation          | Coarse unless platform supports path controls | Strong repository-level separation        |
| Release independence       | Possible but needs discipline                 | Built in                                  |
| POC refactoring            | Easy                                          | More expensive                            |
| CI efficiency              | Requires change detection and caching         | Naturally isolated per repository         |
| Long-term repository size  | Can become large                              | Distributed                               |
| Operational overhead       | Low                                           | Higher                                    |

## A monorepo does not mean one deployable

This distinction is important. The repository can contain independently built and deployed components:

```text
/apps/portal-web
/apps/viewer-ohif
/services/case-api
/deploy/local
/contracts/openapi
/tests/e2e
```

Each component should still have:

* Its own container image
* Explicit dependencies
* An independent build target
* Separate configuration
* Health and readiness checks
* A defined owner
* A versionable API boundary
* Path-filtered CI jobs

The monorepo is a source-control strategy, not a justification for creating a distributed monolith.

## Monorepo risks and controls

### Slow or noisy CI

Avoid rebuilding everything for every change. Use path-aware jobs:

| Changed path         | Required jobs                                  |
| -------------------- | ---------------------------------------------- |
| `/services/domain`   | F# domain, API, contract and integration tests |
| `/services/case-api` | API and integration tests                      |
| `/apps/portal-web`   | Frontend and browser smoke tests               |
| `/apps/viewer-ohif`  | Viewer fixture and browser tests               |
| `/contracts`         | All producers and consumers                    |
| `/deploy/local`      | Full Compose smoke test                        |
| `/security`          | Policy and documentation checks                |

Run the complete end-to-end suite on the default branch and release candidates.

### Accidental coupling

Prevent services from importing each other’s implementation code. Sharing should be limited to intentional packages and contracts.

For this POC:

* The portal consumes generated OpenAPI clients.
* The API does not reference frontend code.
* OHIF configuration does not import case-service internals.
* F# domain logic does not depend on ASP.NET, PostgreSQL, Orthanc, or Keycloak types.

### Broad access

Use `CODEOWNERS`, required reviews, protected branches, and environment-level deployment permissions. If a future component requires genuinely restricted source access, that may justify extraction into a separate repository.

### Repository growth

Do not commit DICOM fixture binaries casually. Store larger fixtures in an approved artifact store and version their manifest and checksums in Git.

## When separate repositories become preferable

Split a component when several of these are true:

* It has a separate owning team.
* It has an independent release cadence.
* It supports external consumers.
* It requires materially different source-access permissions.
* It must be maintained or deployed independently for years.
* Coordinated monorepo releases are becoming a bottleneck.
* Its dependencies or toolchain make monorepo CI inefficient.
* Its interface has stabilized sufficiently to be versioned independently.
* A regulatory or contractual boundary requires stronger isolation.

The mobile application may eventually satisfy these conditions. A facility-side DICOM gateway may also warrant a separate repository because it has different deployment, native-library, endpoint-security, and release requirements.

## Recommendation

Use the monorepo for Stage 1, but design it to permit later extraction:

1. Keep deployables in separate top-level directories.
2. Communicate through OpenAPI, OIDC, DICOMweb, and events—not internal imports.
3. Give each deployable its own Dockerfile and test target.
4. Use path-filtered CI with a full-stack integration gate.
5. Pin external components such as OHIF, Orthanc, PostgreSQL, and Keycloak.
6. Maintain `CODEOWNERS` by component.
7. Version database migrations and public contracts explicitly.
8. Record extraction criteria in an architecture decision record.

This gives the POC the coordination benefits of a monorepo without making it difficult to split mature services later.
