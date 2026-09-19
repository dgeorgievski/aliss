## Executive assessment

The plan is directionally sound, but it is not yet POC-ready. It mixes a reasonable imaging workflow with several elements that substantially increase clinical, regulatory, and engineering risk.

The best POC is:

> A provider-to-radiologist, asynchronous second-opinion workflow for one imaging modality, one originating jurisdiction, and one small group of credentialed radiologists—without AI, patient-direct uploads, treatment recommendations, or automated routing.

Start with synthetic or properly de-identified DICOM studies. Only move to identifiable patient data after the legal, clinical, privacy, and security gates are satisfied.

Also, Azure and AWS are not “HIPAA certified.” They offer HIPAA-eligible services and BAAs, but the customer remains responsible for the application and operating model. Both [Microsoft](https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-hipaa-us) and [AWS](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/) explicitly make this distinction.

## What should change in the current plan

| Current proposal                                    | Recommendation                                                                                                                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Radiology, neurology, ultrasound and X-ray together | Begin with one use case, such as asynchronous X-ray second opinions. Neurology is a specialty, not an imaging modality; ultrasound acquisition and interpretation introduce different workflows.                     |
| Hospitals, clinics and patients upload studies      | Limit the first clinical pilot to an originating healthcare provider. Direct patient upload introduces identity verification, informed-consent, clinical-context and record-release issues.                          |
| AI pre-analysis in the initial workflow             | Remove AI from the POC. It introduces medical-device validation, intended-use restrictions, additional vendors, data-processing purposes and clinical safety risks.                                                  |
| Feedback loop retrains AI                           | Remove entirely. Reuse of clinical data for model training is a separate purpose requiring additional legal basis, governance and validation.                                                                        |
| Treatment guidance                                  | Limit the deliverable to a radiology report or second opinion. Treatment recommendations materially expand the medical practice and liability scope.                                                                 |
| “End-to-end encryption”                             | Specify TLS in transit, encryption at rest, private service connections, managed keys and authorized decryption. True zero-knowledge E2EE is generally incompatible with server-side processing and browser viewing. |
| “HIPAA/GDPR compliant”                              | Replace with a documented responsibility matrix, risk analysis, DPIA, contracts, data-flow register, transfer mechanism and technical controls.                                                                      |
| ≥90% sensitivity and 500 cases/day                  | These are inappropriate initial POC metrics. Measure workflow completion, report turnaround, upload reliability, access isolation and clinical discrepancy rates.                                                    |

## Recommended two-stage POC

### Stage 1: Engineering POC

Use synthetic or properly de-identified DICOM studies.

Scope:

* One modality, preferably plain X-ray or CT.
* One uploading clinic.
* Two or three radiologists.
* Manual case assignment.
* Browser-based DICOM viewing.
* Structured draft and final report.
* No patient accounts.
* No EHR integration.
* No AI.
* No billing.
* No clinical use or treatment decisions.

HIPAA de-identification requires either Safe Harbor or expert determination. DICOM headers, private tags, overlays and burned-in pixel text must all be considered; simply removing the patient-name tag is insufficient. See the [HHS de-identification guidance](https://www.hhs.gov/hipaa/for-professionals/special-topics/de-identification/index.html).

For GDPR, pseudonymized data remains personal data. Only data rendered effectively anonymous falls outside GDPR.

### Stage 2: Controlled clinical pilot

Use real patient studies only after:

* The originating provider and radiologists are authorized to provide the service.
* Controller/processor roles are documented.
* BAAs and GDPR processing agreements are executed.
* A HIPAA security risk analysis and GDPR DPIA are approved.
* Cross-border transfer arrangements are established.
* Retention, patient rights and breach procedures are operational.
* The viewer and radiologist workstation are approved for the intended diagnostic use.
* Professional liability and credentialing are confirmed.

## Minimal Azure technical architecture

Azure is a particularly simple fit because Azure Health Data Services includes a managed DICOM service with DICOMweb APIs, regional storage and RBAC. Microsoft documents these capabilities in its [DICOM service overview](https://learn.microsoft.com/en-us/azure/healthcare-apis/dicom/overview).

```mermaid
flowchart TD
    A["Clinic uploader"] --> B["Portal + MFA"]
    B --> C["Case API"]
    C --> D["Regional DICOM store"]
    D --> E["Radiologist viewer"]
    E --> F["Versioned final report"]
    C --> G["Audit logs and alerts"]
```

Minimum components:

| Capability       | Minimal implementation                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Identity         | Microsoft Entra ID; named accounts, mandatory MFA and separate clinic/radiologist/admin roles             |
| Web application  | Azure App Service or Container Apps; one API and one web frontend                                         |
| Image storage    | Azure Health Data Services DICOM service using DICOMweb                                                   |
| Viewer           | OHIF viewer connected through the application authorization layer                                         |
| Case metadata    | Azure SQL or PostgreSQL containing case ID, assignment, status and report metadata                        |
| Reports          | Structured report plus immutable/versioned PDF or equivalent final artifact                               |
| Secrets          | Azure Key Vault; no credentials in code or CI/CD variables                                                |
| Network security | Private Endpoint for the DICOM service; restricted application egress and no publicly addressable storage |
| Audit            | Azure Monitor/Log Analytics, with PHI excluded from application and diagnostic logs                       |
| Deployment       | Terraform or Bicep with separate development and clinical environments                                    |
| Notifications    | Email/SMS containing only a case reference and portal link—never patient information                      |

Azure Private Link can disable public traffic to the healthcare workspace and expose the DICOM service through private addressing, as described in Microsoft’s [Private Link guidance](https://learn.microsoft.com/en-us/azure/healthcare-apis/configure-private-link).

The equivalent AWS design would use AWS HealthImaging, Cognito/IAM, a small API service, KMS and CloudTrail. HealthImaging is currently on AWS’s HIPAA-eligible list, but DICOM retrieval and image-frame activity require deliberate CloudTrail data-event configuration for complete auditing.

## Non-negotiable security controls

The POC should include these from its first deployment:

* MFA for every clinician and administrator.
* Case-scoped authorization: a radiologist sees only assigned cases.
* No shared accounts or permanent download links.
* Short-lived access tokens and immediate account revocation.
* TLS 1.2 or later and encryption at rest.
* No PHI in URLs, email subject lines, telemetry, exception traces or support tickets.
* Malware and file-format validation before processing uploads.
* DICOM allowlisting and validation, including private-tag handling.
* Immutable audit records for upload, view, assignment, report release, download and deletion.
* Versioned reports; amendments never overwrite the original.
* Encrypted backup and tested restoration.
* Vulnerability scanning, dependency scanning, secret scanning and a focused penetration test.
* Incident playbook with internal notification targets substantially shorter than statutory deadlines.
* A defined retention/deletion schedule rather than indefinite storage.

HIPAA requires administrative, physical and technical safeguards—not merely encryption—and requires a risk analysis covering all ePHI. See the [HHS Security Rule](https://www.hhs.gov/hipaa/for-professionals/security/index.html). A cloud provider that stores even encrypted ePHI is normally a business associate and requires a BAA, according to [HHS cloud guidance](https://www.hhs.gov/hipaa/for-professionals/faq/2075/may-a-hipaa-covered-entity-or-business-associate-use-cloud-service-to-store-or-process-ephi/index.html).

## HIPAA and GDPR operating model

### HIPAA

First determine whether the company is:

* A business associate serving a US covered healthcare provider.
* A covered healthcare provider itself.
* A direct-to-consumer service outside HIPAA.

If it is a business associate, it needs:

* A BAA with every US covered-entity customer.
* Downstream BAAs with relevant subcontractors.
* A documented security risk analysis and risk-management plan.
* Privacy, access, workforce, incident and contingency procedures.
* A breach-notification workflow.

A direct-to-consumer service may fall outside HIPAA, but that is not a regulatory safe harbor. The FTC Health Breach Notification Rule and state consumer-health privacy laws may apply. HHS explains the HIPAA entity boundary on its [covered entities and business associates page](https://www.hhs.gov/hipaa/for-professionals/covered-entities/index.html).

### GDPR

Medical images and reports are special-category health data. The project needs both:

* An Article 6 lawful basis.
* An Article 9 condition for processing health data—often Article 9(2)(h) for healthcare delivered by or under the responsibility of a professional subject to confidentiality, depending on the actual relationship and national law.

“Patient consent” should not be used as a generic substitute for determining the correct lawful basis.

The minimum GDPR package should include:

* Controller/processor role analysis.
* Article 28 data-processing agreements.
* Records of processing activities.
* Privacy notice and data-subject request procedure.
* Data minimization and purpose limitation.
* Retention schedule by jurisdiction.
* DPIA before clinical processing.
* DPO assessment.
* GDPR breach workflow, including the potential 72-hour supervisory-authority deadline.
* Subprocessor register and change-notification process.

These obligations derive from the [official GDPR text](https://eur-lex.europa.eu/eli/reg/2016/679/oj), particularly Articles 5, 6, 9, 25, 28, 30, 32–35 and 44–49.

### EU-to-US access

Keeping data in an EU cloud region does not, by itself, eliminate the cross-border issue. If a US-based radiologist remotely accesses identifiable EU patient data, that access can constitute an international transfer.

A transfer mechanism may include:

* The EU–US Data Privacy Framework, where the US recipient is eligible and certified.
* Standard Contractual Clauses.
* Another valid Chapter V mechanism.

The relationship still needs a transfer assessment and appropriate contractual, technical and organizational safeguards. The [EDPB transfer guidance](https://www.edpb.europa.eu/system/files/documents/2023-02/edpb_guidelines_05-2021_interplay_between_the_application_of_art3-chapter_v_of_the_gdpr_v2_en_0.pdf) specifically addresses when remote access constitutes a transfer, and the Commission publishes the applicable [Standard Contractual Clauses](https://commission.europa.eu/law/law-topic/data-protection/international-dimension-data-protection/standard-contractual-clauses-scc_en).

## The largest blocker is not technical

A US radiologist is not automatically permitted to diagnose a patient merely because the radiologist is licensed somewhere in the US.

For US patients, state boards generally treat telemedicine as occurring where the patient is located. The FSMB reports that all US state boards and listed territories require licensure or an applicable registration/exception in the patient’s location. See the [FSMB state telemedicine overview](https://www.fsmb.org/siteassets/advocacy/key-issues/telemedicine_policies_by_state.pdf).

For non-US patients, counsel must evaluate the originating country’s:

* Medical-practice and teleradiology rules.
* Recognition of foreign medical licenses.
* Facility credentialing requirements.
* Medical-record requirements.
* Data localization and transfer restrictions.
* Malpractice and insurance rules.
* Whether the report can be a primary diagnosis or only an advisory second opinion.

This jurisdiction matrix should be completed before processing the first real patient case.

## Practical POC exit criteria

The initial engineering POC is successful when:

* 25–50 test studies upload, render and complete without data corruption.
* Users cannot access unassigned cases.
* Every image view, report action and administrative change is auditable.
* No test identifies PHI in logs or notifications.
* Account revocation terminates access promptly.
* Backup restoration is demonstrated.
* A report can be finalized, amended and exported with a complete version history.
* A threat model and security risk assessment have no unresolved critical findings.

The plan’s next milestone should therefore be a narrow de-identified imaging workflow—not vendor procurement for AI or a 500-case-per-day platform.

This is an architectural and compliance assessment, not jurisdiction-specific legal or medical advice. Healthcare and privacy counsel should approve the clinical operating model before the clinical-pilot stage.

If helpful, I can set up “Track remote-diagnostics regulatory changes” so significant HIPAA, GDPR and telemedicine updates do not get missed.
