## Recommended direction

For the initial Windows, macOS and web scope, I would make React/TypeScript—not Flutter—the primary UI stack because OHIF and Cornerstone already live in that ecosystem.

Use Flutter later for mobile companion applications. Keep all clients connected through the same OpenAPI and DICOMweb contracts.

The resulting stack is:

* Web: React + TypeScript.
* Diagnostic viewer: OHIF + Cornerstone3D.
* Windows/macOS uploader: Tauri + Rust + DCMTK.
* Optional packaged radiologist workstation: Electron + OHIF.
* Mobile later: Flutter/Dart.
* Backend: ASP.NET Core.
* Imaging archive: Azure Health Data Services DICOM.
* Business data: PostgreSQL.
* Integration standards: DICOMweb, REST/OpenAPI and later FHIR.

## Capability matrix

### Client and clinical workflow

| Capability                 | Recommended stack                                         | POC scope | Rationale                                                                                              |
| -------------------------- | --------------------------------------------------------- | --------: | ------------------------------------------------------------------------------------------------------ |
| Authentication UI          | React + OIDC                                              |       Yes | Integrates cleanly with Entra External ID and browser-based MFA                                        |
| Clinic portal              | React + TypeScript                                        |       Yes | Forms, study status, upload history and case tracking                                                  |
| Radiologist worklist       | React + TypeScript                                        |       Yes | Can share routing, identity and design components with OHIF                                            |
| Diagnostic image viewer    | OHIF stable release + Cornerstone3D                       |       Yes | Existing DICOMweb, 2D/3D, measurement and extension framework                                          |
| Structured report editor   | React form components                                     |       Yes | Use controlled fields and templates, not a general-purpose rich-text editor                            |
| Report finalization        | Backend-generated immutable version                       |       Yes | Server records signer, timestamp, content hash and version                                             |
| Patient portal             | Flutter mobile or React web                               |     Later | Avoid direct-patient workflow during the first clinical pilot                                          |
| Mobile clinician companion | Flutter/Dart                                              |     Later | Worklist, status, alerts and report review                                                             |
| Mobile image preview       | Flutter plus server-rendered images or limited viewer     |     Later | For reference only, not primary diagnosis                                                              |
| Mobile primary diagnosis   | None initially                                            |        No | Screen characteristics, viewer validation and device variability make this a separate clinical product |
| Localization               | ICU-compatible message catalogs                           |       Yes | Required for international use; avoid text embedded in code                                            |
| Accessibility              | Semantic HTML in React; platform accessibility in Flutter |       Yes | Especially important for patient-facing workflows                                                      |

OHIF is already structured as a React component platform with Cornerstone-based 2D/3D rendering, DICOM structured-report support and workflow-specific extensions. Building the surrounding web application in React avoids a Flutter-to-JavaScript integration boundary inside the primary workstation. See the [OHIF architecture](https://docs.ohif.org/development/architecture/).

### Desktop applications

| Capability                        | Recommended stack                           | Notes                                                                         |
| --------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| Basic desktop access              | Browser application                         | Preferred initial approach; Chrome/Edge on Windows and Chrome/Safari on macOS |
| Dedicated clinic uploader         | Tauri 2 + React + Rust                      | Small desktop shell with controlled native filesystem access                  |
| Folder and media scanning         | Rust native layer                           | Enumerate folders without loading large studies into the UI process           |
| DICOM validation                  | DCMTK sidecar or linked native service      | Validate files, transfer syntaxes, UIDs and study consistency                 |
| Local PACS connectivity           | Orthanc edge gateway or DCMTK               | Use DICOM C-STORE/C-FIND locally and DICOMweb toward the cloud                |
| Resumable uploads                 | Rust upload manager with encrypted manifest | Retry at instance level and verify checksums                                  |
| Dedicated radiologist workstation | Electron + OHIF                             | Only if customers require an installed application                            |
| Application updates               | Signed Tauri/Electron update packages       | Updates must be signed, staged and auditable                                  |
| Windows distribution              | Signed MSIX/MSI                             | Enterprise installation and device-management support                         |
| macOS distribution                | Signed and notarized DMG/PKG                | Required for dependable enterprise deployment                                 |
| Offline image cache               | Avoid initially                             | Introduces endpoint encryption, deletion, backup and breach risks             |

Tauri supports Windows, macOS, iOS and Android, but it uses the operating system’s native web renderer. That creates rendering differences between WebView2 on Windows and WKWebView on macOS. [Tauri’s platform description](https://tauri.app/) confirms this model.

For a diagnostic workstation, Electron has one notable advantage: it bundles Chromium, producing a more consistent rendering target across Windows and macOS. This costs more disk and memory but reduces browser-engine variability. Electron documents its bundled-Chromium model on its [official site](https://www.electronjs.org/).

Therefore:

* Tauri is the better clinic uploader.
* Electron is the safer installed shell for OHIF if a dedicated diagnostic workstation is required.
* A normal browser remains the simplest POC radiologist client.

### Backend and data services

| Capability                  | Recommended stack                                   |                    POC scope |
| --------------------------- | --------------------------------------------------- | ---------------------------: |
| API gateway/BFF             | ASP.NET Core                                        |                          Yes |
| Authentication enforcement  | Microsoft Identity libraries + Entra External ID    |                          Yes |
| Case orchestration          | ASP.NET Core service                                |                          Yes |
| Business database           | Managed PostgreSQL                                  |                          Yes |
| DICOM storage               | Azure Health Data Services DICOM                    |                          Yes |
| DICOM upload/retrieval      | STOW-RS, QIDO-RS and WADO-RS                        |                          Yes |
| DICOM authorization proxy   | ASP.NET Core with case-scoped authorization         |                          Yes |
| Report document storage     | Encrypted Azure Blob Storage                        |                          Yes |
| Background jobs             | Azure Service Bus + worker service                  |                          Yes |
| Notifications               | Azure Communication Services or provider API        |     Later; never include PHI |
| Secrets and keys            | Azure Key Vault + Managed Identity                  |                          Yes |
| Audit events                | Append-only application audit table + Azure Monitor |                          Yes |
| Telemetry                   | OpenTelemetry                                       |                          Yes |
| FHIR resources              | Azure FHIR service                                  |                        Later |
| Hospital HL7 v2 integration | Dedicated integration engine                        |                        Later |
| AI inference                | Isolated Python inference service                   |                        Later |
| Search                      | PostgreSQL initially                                | Yes; avoid another datastore |
| Infrastructure              | Terraform or Bicep                                  |                          Yes |
| CI/CD                       | GitHub Actions or Azure DevOps                      |                          Yes |

The backend must authorize every study request. The browser or desktop client should never receive a general Azure credential capable of querying the entire DICOM store.

## DICOM technology matrix

The C++ libraries address different parts of the problem.

| Technology                                                | Best use                                                     |                               Use in POC? | Important boundary                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------: | --------------------------------------------------------------------------------------- |
| [OHIF](https://docs.ohif.org/)                            | Complete web imaging workstation                             |                                       Yes | Viewer application, not a PACS                                                          |
| [Cornerstone3D](https://www.cornerstonejs.org/)           | Browser image rendering and measurement engine               |                   Indirectly through OHIF | Lower-level library; avoid rebuilding OHIF unless necessary                             |
| [DCMTK](https://dcmtk.org/en/dcmtk/)                      | DICOM parsing, validation, modification and DIMSE networking |              Yes, in desktop/edge tooling | Excellent utility toolkit, not a complete viewer                                        |
| [GDCM](https://gdcm.sourceforge.net/3.0/html/index.xhtml) | DICOM parsing and image-codec handling                       |                                  Optional | Useful for difficult transfer syntaxes and pixel conversion                             |
| [Orthanc](https://orthanc.uclouvain.be/book/)             | Lightweight PACS, facility gateway and development archive   | Yes for local development or edge gateway | If self-hosted with PHI, your team owns patching, hardening, backup and availability    |
| ITK                                                       | Registration, segmentation and image processing              |                                        No | Analytics library, not a diagnostic workstation                                         |
| VTK                                                       | Advanced 3D visualization                                    |                                        No | Valuable later for specialist visualization; excessive for the first POC                |
| Azure DICOM service                                       | Managed cloud DICOM archive                                  |                                       Yes | Storage and DICOMweb services; business authorization still belongs in your application |

Orthanc’s official DICOMweb plugin implements QIDO-RS, WADO-RS and STOW-RS and can operate as both client and server. This makes it well suited to a facility-side bridge, although its documentation notes that the full DICOMweb standard is not implemented. See the [Orthanc DICOMweb documentation](https://orthanc.uclouvain.be/book/plugins/dicomweb.html).

### Where DCMTK belongs

Use DCMTK in a native helper process for:

* Detecting whether an input file is valid DICOM.
* Extracting only the metadata needed to build an upload manifest.
* Identifying study, series and instance UIDs.
* Detecting mixed-patient or mixed-study folders.
* Validating supported SOP classes and transfer syntaxes.
* Removing or transforming metadata for the de-identified engineering POC.
* Communicating with legacy PACS through C-STORE when required.
* Producing diagnostic logs without recording PHI.

Do not expose the C++ library directly to the browser. The Tauri Rust process can invoke a narrowly scoped DCMTK sidecar and return sanitized results to the React UI.

## Client deployment model

```mermaid
flowchart TD
    A["React web application"] --> B["Case API"]
    C["Tauri clinic uploader"] --> B
    D["OHIF viewer"] --> E["DICOM authorization proxy"]
    B --> E
    E --> F["Managed DICOM store"]
    G["Flutter mobile apps later"] --> B
```

### Web client

One React application provides:

* Login.
* Case creation.
* Study upload for smaller POC datasets.
* Worklist.
* Patient clinical context.
* Report entry.
* Administration.

OHIF runs as a separate same-origin route such as:

```text
https://app.example.com/cases/{caseId}
https://app.example.com/viewer/{caseId}
```

The URL should contain only an opaque case identifier, never patient name, medical-record number or study description.

### Windows and macOS

The Tauri uploader handles large studies and local integration. It should:

1. Read a selected folder.
2. Build a DICOM manifest locally.
3. Validate patient and study consistency.
4. Request an upload session from the backend.
5. Upload instances using bounded concurrency.
6. Retry individual failures.
7. Submit checksums and instance counts.
8. Delete temporary state after server confirmation.

The installed radiologist application can wait until the browser version has been clinically evaluated. If required, package the same OHIF/React build in Electron.

### Mobile later

Flutter remains a good choice for iPhone and Android because the mobile application should be a companion rather than the diagnostic viewer.

Appropriate mobile capabilities include:

* MFA and biometric re-entry.
* Worklist notifications.
* Case status.
* Report review.
* Secure communication.
* Patient consent and profile management.
* Limited reference images clearly marked as non-diagnostic.

Flutter officially supports the required mobile and desktop targets, but using it only where it adds value avoids forcing OHIF through Flutter’s JavaScript interoperability layer. See the current [Flutter platform matrix](https://docs.flutter.dev/reference/supported-platforms).

## Repository structure

A practical monorepo could look like:

```text
/apps
  /portal-web             React clinic and radiologist workflow
  /viewer-ohif            Configured OHIF distribution
  /uploader-desktop       Tauri application
  /mobile                 Flutter application, added later
/services
  /case-api               ASP.NET Core
  /dicom-proxy            ASP.NET Core
  /background-worker      ASP.NET Core worker
/native
  /dicom-tools            DCMTK wrapper/sidecar
/packages
  /api-typescript         Generated OpenAPI client
  /ui-react               Shared React components
  /contracts              OpenAPI and event schemas
/infrastructure
  /terraform
/security
  /threat-models
  /control-mappings
```

Generate both TypeScript and Dart API clients from the same OpenAPI specification. That gives you contract reuse without trying to share incompatible UI code.

## Recommended implementation sequence

1. React portal with authentication, worklist and reporting.
2. OHIF connected to a development Orthanc instance using de-identified studies.
3. ASP.NET Core case API and DICOM authorization proxy.
4. Replace development storage with Azure Health Data Services DICOM.
5. Add the Tauri/DCMTK desktop uploader.
6. Conduct security and clinical workflow validation.
7. Package OHIF in Electron only if an installed diagnostic workstation is required.
8. Add Flutter mobile clients after the provider-led workflow is stable.

This keeps the first POC small while establishing durable API boundaries for every later client.

```md
Why was ASP.NET Core selected for back-end development and not Rust or Go
```
ASP.NET Core was selected as a conservative enterprise-healthcare default, not because Rust or Go are technically incapable. The deciding factors were integration velocity, Azure alignment, and maintainability—not raw performance.

## Why ASP.NET Core fit the proposed backend

The backend’s main responsibilities are expected to be:

* OIDC authentication and policy-based authorization.
* Case and report workflows.
* PostgreSQL transactions.
* DICOMweb proxying.
* Audit-event generation.
* Background jobs.
* Azure service integration.

This is mostly business and integration logic rather than CPU-intensive image processing. ASP.NET Core is particularly strong here because it provides:

* Mature Entra ID and Microsoft Identity integration.
* Fine-grained authorization policies and claims handling.
* Strong OpenAPI, validation and dependency-injection support.
* Mature PostgreSQL and transactional tooling.
* Well-supported Azure SDKs for Key Vault, Blob Storage, Service Bus and managed identity.
* Built-in health checks, rate limiting, structured logging and configuration.
* A large enterprise hiring and support ecosystem.
* Long-term-support releases that suit controlled healthcare deployments.

It reduces the amount of security and application infrastructure the team must assemble itself.

## Direct comparison

| Criterion                       | ASP.NET Core           | Go                  | Rust                   |
| ------------------------------- | ---------------------- | ------------------- | ---------------------- |
| POC development speed           | Excellent              | Excellent           | Moderate               |
| Azure/Entra integration         | Excellent              | Good                | Adequate               |
| Complex workflow/domain logic   | Excellent              | Good                | Good, but verbose      |
| PostgreSQL transactions         | Excellent              | Excellent           | Good                   |
| HTTP/DICOMweb proxy             | Excellent              | Excellent           | Excellent              |
| High-concurrency transfers      | Very good              | Excellent           | Excellent              |
| Memory efficiency               | Good                   | Excellent           | Excellent              |
| Memory safety                   | Managed runtime        | Garbage collected   | Compile-time ownership |
| Native C/C++ interoperability   | Adequate               | Good through cgo    | Excellent              |
| Developer learning curve        | Moderate               | Low–moderate        | High                   |
| Enterprise healthcare ecosystem | Strong                 | Growing             | Limited                |
| Build and deployment simplicity | Good                   | Excellent           | Excellent after build  |
| Runtime patching footprint      | .NET runtime/container | Small static binary | Small static binary    |
| Cloud portability               | Very good              | Excellent           | Excellent              |

## Where Go may actually be the better choice

Go would be my strongest alternative. I would likely select it if:

* The team already has good Go expertise.
* Cloud portability is more important than Azure-specific integration.
* Services are intentionally small and independent.
* The DICOM proxy will handle many concurrent streaming requests.
* Low memory use and simple container deployment matter.
* The team prefers explicit application composition over a larger framework.

Go is especially attractive for:

* DICOMweb authorization proxy.
* Upload-session manager.
* Background transfer workers.
* Checksum and manifest processing.
* Audit-event collectors.
* Facility gateway control plane.

For this system, a Go backend is entirely credible and might be simpler operationally than .NET.

Its main disadvantage is not technical capability. It is that complex clinical workflow code can become repetitive unless the team establishes conventions for validation, authorization, transactions and error modeling early.

## Where Rust fits best

Rust provides excellent security and performance properties, but those strengths are most valuable in components that process untrusted binary data or interact with native libraries.

I would use Rust for:

* The Tauri desktop uploader.
* Local file and directory handling.
* DCMTK or GDCM integration.
* DICOM validation and metadata extraction.
* Transfer-syntax or pixel-processing components.
* High-performance streaming and checksum operations.
* A hardened facility-side gateway.

I would be less inclined to use Rust for the initial case-management backend because:

* Most of the code would be authentication, database CRUD, validation and workflow state changes.
* Rust’s ownership model adds development effort without materially improving those operations.
* Entra/Azure integrations and enterprise authentication examples are less comprehensive.
* Healthcare-domain libraries and available developers are more limited.
* Compile-time safety does not replace authorization testing, privacy controls or secure workflow design.

Rust remains viable if the team is already experienced with Axum or Actix Web, SQLx and the relevant cloud SDKs. In that case, the learning-curve objection largely disappears.

## My revised recommendation

The language should follow team expertise:

| Team situation                                         | Recommended backend                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| Strong C# or Azure enterprise background               | ASP.NET Core                                                           |
| Strong Go/platform engineering background              | Go                                                                     |
| Strong Rust team with native imaging expertise         | Rust                                                                   |
| No clear team preference                               | ASP.NET Core for workflow services; Rust for desktop/native components |
| Highest priority is lean, cloud-neutral services       | Go                                                                     |
| Highest priority is native safety and DICOM processing | Rust                                                                   |

A sensible mixed implementation would be:

```mermaid
flowchart TD
    A["React and Flutter clients"] --> B["Go or ASP.NET case API"]
    B --> C["DICOMweb proxy"]
    C --> D["Managed DICOM store"]
    E["Rust desktop uploader"] --> B
    E --> F["DCMTK or GDCM"]
```

My practical preference would be:

* Go or ASP.NET Core for the cloud backend.
* Rust for the desktop uploader and native DICOM boundary.
* C++ only behind DCMTK/GDCM wrappers.
* React/OHIF for web imaging.
* Flutter for later mobile applications.

If the team is equally proficient in all three, I would choose **Go for the POC backend**. It provides the best balance of implementation speed, concurrency, small deployment artifacts and cloud neutrality. ASP.NET Core becomes preferable when deep Azure/Entra integration and conventional enterprise development are the stronger priorities.

