## Verdict

F# is a strong choice for this POC—arguably better than C# for the case workflow and authorization domain—provided at least two team members can comfortably maintain it.

My assessment:

* **8/10** with an experienced F# team.
* **5/10** if only one developer knows F#.
* Same ASP.NET Core runtime, performance, Azure SDKs and security middleware as C#.
* Better modeling of clinical states and invalid transitions.
* Slightly more friction at JSON, ORM, code-generation and documentation boundaries.

Microsoft officially supports creating ASP.NET Core web services in F#, so this is not an exotic runtime arrangement. See the [Microsoft F# web-service tutorial](https://learn.microsoft.com/en-us/visualstudio/get-started/tutorial-fsharp-web-app?view=visualstudio).

## Where F# adds meaningful value

The strongest benefit is representing the clinical workflow explicitly.

Instead of a mutable object with arbitrary combinations such as:

```text
Status = Finalized
Radiologist = null
Report = null
```

F# can model only valid states:

```fsharp
type UploadedCase =
    {
        CaseId: CaseId
        StudyId: StudyId
        CreatedAt: DateTimeOffset
    }

type AssignedCase =
    {
        CaseId: CaseId
        StudyId: StudyId
        RadiologistId: RadiologistId
        AssignedAt: DateTimeOffset
    }

type FinalizedCase =
    {
        CaseId: CaseId
        StudyId: StudyId
        RadiologistId: RadiologistId
        ReportId: ReportId
        FinalizedAt: DateTimeOffset
    }

type CaseState =
    | Uploaded of UploadedCase
    | Assigned of AssignedCase
    | InReview of AssignedCase
    | Finalized of FinalizedCase
    | Cancelled of reason: string
```

A transition becomes a controlled function:

```fsharp
type AssignmentError =
    | CaseAlreadyAssigned
    | CaseNotAssignable
    | RadiologistNotAuthorized

let assign radiologist now case =
    match case with
    | Uploaded uploaded when radiologist.CanRead uploaded.StudyId ->
        Ok(
            Assigned
                {
                    CaseId = uploaded.CaseId
                    StudyId = uploaded.StudyId
                    RadiologistId = radiologist.Id
                    AssignedAt = now
                }
        )

    | Uploaded _ ->
        Error RadiologistNotAuthorized

    | Assigned _ ->
        Error CaseAlreadyAssigned

    | _ ->
        Error CaseNotAssignable
```

Discriminated unions and exhaustive pattern matching make newly introduced workflow states visible at compile time. This is valuable for report finalization, amendment, cancellation, assignment and data-release logic. Microsoft documents these properties in the [F# discriminated-union reference](https://learn.microsoft.com/en-us/dotnet/fsharp/language-reference/discriminated-unions).

## Recommended F# architecture

Use a functional core surrounded by a conventional ASP.NET Core shell:

```mermaid
flowchart TD
    A["ASP.NET Core HTTP shell"] --> B["F# application workflows"]
    B --> C["Pure domain model"]
    B --> D["Persistence and cloud ports"]
    D --> E["PostgreSQL and Azure services"]
```

### HTTP shell

Responsible for:

* OIDC authentication.
* ASP.NET Core authorization policies.
* Rate limiting.
* Request-size limits.
* Correlation IDs.
* JSON serialization.
* OpenAPI.
* Health checks.
* Dependency injection.

Keep this layer thin. It converts HTTP requests into domain commands and domain results into HTTP responses.

### Functional application layer

Responsible for:

* Creating cases.
* Assigning radiologists.
* Starting and completing reviews.
* Finalizing and amending reports.
* Applying retention rules.
* Recording consent or authorization evidence.
* Generating audit events.
* Preventing invalid state transitions.

This is where F# provides the most value.

### Infrastructure adapters

Wrap the object-oriented .NET libraries behind narrow F# functions:

* PostgreSQL.
* Azure Health Data Services.
* Azure Blob Storage.
* Service Bus.
* Key Vault.
* Microsoft identity libraries.
* OpenTelemetry.

The rest of the application should not depend directly on Azure SDK types.

## Capability assessment

| Capability               |       F# suitability | Recommendation                                                |
| ------------------------ | -------------------: | ------------------------------------------------------------- |
| Case state machine       |            Excellent | Use discriminated unions and transition functions             |
| Authorization decisions  |            Excellent | Express decisions as pure functions returning `Result`        |
| Report lifecycle         |            Excellent | Model draft, finalized, amended and withdrawn separately      |
| Validation               |            Excellent | Use validated domain types rather than strings everywhere     |
| Audit-event generation   |            Excellent | Return audit events from successful transitions               |
| ASP.NET Core hosting     |            Excellent | Same runtime and middleware as C#                             |
| Entra ID integration     |                 Good | Use standard .NET libraries behind a small adapter            |
| PostgreSQL               |       Good–Excellent | Use Npgsql with explicit SQL                                  |
| DICOMweb proxy           |                 Good | Stream HTTP payloads; do not parse pixels in F#               |
| Azure SDK integration    |                 Good | APIs work, but most documentation examples are in C#          |
| OpenAPI generation       |                 Good | Keep wire contracts simple and explicit                       |
| JSON serialization       | Good with discipline | Do not expose domain unions directly as public API contracts  |
| EF Core                  |               Medium | Functional domain models and EF entities have different needs |
| Hiring and onboarding    |               Medium | Smaller developer pool than C#, Go or TypeScript              |
| Native DICOM/C++ interop |               Medium | Keep this in the Rust/DCMTK desktop component                 |
| Image processing         |             Poor fit | Use established C++ or Python imaging services                |

## Web framework choice

There are two reasonable approaches.

### Preferred for the POC: ASP.NET Core plus Giraffe

Giraffe provides functional routing and handler composition while remaining ASP.NET Core middleware. It still benefits from ASP.NET authentication, logging, hosting and dependency injection. The project describes itself as a functional ASP.NET Core framework rather than a separate server platform; see the [Giraffe project](https://github.com/giraffe-fsharp/Giraffe).

Example:

```fsharp
let caseRoutes =
    choose [
        GET >=> routef "/cases/%O" getCase
        POST >=> route "/cases" >=> requireClinicUser >=> createCase
        POST
        >=> routef "/cases/%O/finalize"
        >=> requireRadiologist
        >=> finalizeReport
    ]
```

Use Giraffe for routing and responses, but retain standard ASP.NET Core middleware for security.

### Lower-dependency alternative: ASP.NET Core Minimal APIs

This removes the additional framework dependency. It is appropriate if the team is comfortable translating the C#-oriented ASP.NET documentation into F#.

I would choose Giraffe for an F#-experienced team and Minimal APIs when minimizing dependencies is the overriding concern.

## Persistence recommendation

Avoid coupling F# domain records directly to an ORM.

Use:

* PostgreSQL.
* Plain Npgsql.
* Parameterized SQL.
* Explicit transaction boundaries.
* SQL migration scripts.
* Dedicated persistence records.
* Mapping functions between persistence and domain types.

Npgsql provides regular .NET APIs, transactions, batching and OpenTelemetry integration, all usable from F#. See the [Npgsql API documentation](https://www.npgsql.org/doc/api/Npgsql.html).

Suggested separation:

```fsharp
// Database representation
type CaseRow =
    {
        CaseId: Guid
        Status: string
        StudyId: string
        RadiologistId: Nullable<Guid>
        Version: int64
    }

// Domain representation
type Case =
    | Uploaded of UploadedCase
    | Assigned of AssignedCase
    | Finalized of FinalizedCase
```

This prevents database nullability and string status values from contaminating the domain model.

Use optimistic concurrency on every workflow update:

```sql
UPDATE clinical_case
SET status = @status,
    version = version + 1
WHERE case_id = @case_id
  AND version = @expected_version;
```

If no row is updated, reload and return a concurrency conflict. This is particularly important when an operator and radiologist act on the same case.

## API and JSON boundaries

Do not expose F# discriminated unions directly to React, OHIF or Flutter clients. Their JSON representation can become coupled to a serializer configuration.

Instead, expose stable DTOs:

```fsharp
[<CLIMutable>]
type CaseResponse =
    {
        CaseId: Guid
        Status: string
        StudyId: string
        AssignedRadiologistId: Nullable<Guid>
        Version: int64
    }
```

Recommendations:

* Treat the OpenAPI specification as the public contract.
* Generate TypeScript and Dart clients from it.
* Keep domain types internal.
* Use simple JSON records, arrays, strings and tagged error objects.
* Map `option` and unions explicitly at the boundary.
* Return RFC 9457-style problem details for API errors.
* Never serialize raw exception messages.

## Testing advantage

F# is particularly attractive for property-based tests.

Useful properties include:

* A finalized report can never return to draft.
* Only the assigned radiologist can finalize a report.
* Every successful state transition emits an audit event.
* Every report amendment retains the previous version.
* A user can never retrieve a case belonging to another tenant.
* Cancellation prevents subsequent assignment.
* Retried commands do not create duplicate reports.
* A DICOM instance cannot be associated with two cases accidentally.

FsCheck can generate many state and command combinations and minimize failing examples. Its documentation describes this specification-oriented testing model on the [FsCheck site](https://fscheck.github.io/FsCheck/).

Property-based testing supplements—not replaces—authorization integration tests and end-to-end tests.

## Risks and guardrails

### Team concentration

The largest risk is not the language; it is the bus factor.

Require:

* At least two proficient F# maintainers.
* Written coding conventions.
* Conventional, readable F# rather than advanced type-level abstractions.
* Architecture decision records.
* CI formatting with Fantomas.
* Compiler warnings treated as errors.
* Dependency and compiler upgrades on a defined cadence.

### Excessive functional abstraction

Avoid building a custom effect system, free-monad architecture or elaborate computation-expression framework for the POC.

Use:

* Plain functions.
* Records.
* Discriminated unions.
* `Result`.
* `option`.
* `task { }` at asynchronous boundaries.
* Small interfaces or function records for external services.

### Interoperability friction

Most Azure and ASP.NET examples will be written in C#. Isolate that translation work inside infrastructure modules. Do not allow Azure SDK models to spread throughout the domain.

### Logging PHI

F# makes it easy to print complete records with `%A`. That is dangerous for clinical records.

Prohibit:

```fsharp
logger.LogInformation("Case: {Case}", case)
```

Log opaque identifiers and operational facts only:

```fsharp
logger.LogInformation(
    "Case {CaseId} transitioned from {OldState} to {NewState}",
    caseId,
    oldState,
    newState
)
```

## POC stack with F#

| Layer          | Selection                                              |
| -------------- | ------------------------------------------------------ |
| Runtime        | Current .NET LTS                                       |
| Language       | F#                                                     |
| HTTP           | ASP.NET Core + Giraffe                                 |
| Authentication | Entra External ID/OIDC                                 |
| Authorization  | ASP.NET policies plus F# domain authorization          |
| Database       | PostgreSQL + Npgsql                                    |
| API contract   | OpenAPI-first                                          |
| Async model    | .NET `Task` and F# `task { }`                          |
| JSON           | System.Text.Json with explicit DTO mapping             |
| Testing        | xUnit or Expecto + FsCheck                             |
| Observability  | OpenTelemetry                                          |
| DICOM access   | HTTP streaming to the DICOMweb proxy                   |
| Image parsing  | None in the cloud workflow service                     |
| Native imaging | Rust/DCMTK desktop component                           |
| Deployment     | Linux container on Azure Container Apps or App Service |

## Final recommendation

Use F# for the POC backend if the team is genuinely comfortable with it.

The important design constraints are:

1. Functional domain model for cases, assignments and reports.
2. Thin ASP.NET Core/Giraffe HTTP shell.
3. Plain OpenAPI DTOs at external boundaries.
4. Explicit PostgreSQL persistence mapping.
5. No DICOM pixel processing in the workflow service.
6. Azure and identity SDKs isolated behind adapters.
7. Property-based tests for clinical transitions and authorization.
8. At least two F# maintainers.

Under those constraints, F# is not merely an acceptable substitute for C#—it offers a real safety advantage for a workflow in which invalid state transitions, missing data and ambiguous authorization decisions are meaningful risks.
