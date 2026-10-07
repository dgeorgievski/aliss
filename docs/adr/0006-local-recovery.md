# ADR 0006: Local trusted recovery bundles

Status: Proposed — issue #33; independent QAS and Security review pending.

Aliss's internal synthetic demonstration needs recovery of saved workflow, reports,
audit records and images together. Recreating seed cases is not recovery.

Use a journaled maintenance window: stop the registered source portal and API,
allow the 120-second upload deadline within a 150-second host shutdown budget
and 170-second Docker grace, exclude other writers, retain PostgreSQL advisory
and table locks, and stop Orthanc before copying its storage. Capture a complete
PostgreSQL custom dump and the complete cold Orthanc volume. Resume the same
source containers before publishing a complete private bundle.

Accept only locally registered captures with exact application commit, migration
recipe, component image identities and compatible database settings. Checksums
identify corruption; the separate private capture registry establishes local
lineage. Neither is a signature or protection against a hostile administrator.
The operator must freeze direct SQL, archive and identity administration.

Restore only into a new issue33-owned project. Generate a five-service runtime
without initialization SQL, migrations, seed jobs or automatic restart. Keep
API and portal stopped until database/schema/ACL, saved report, archive and
identity reconciliation succeeds. Failed targets remain quarantined; they are
not silently adopted, reset or retried as empty. The supported restart command
rechecks identity and relationships before ingress. Manual Docker administration
can bypass these controls and is outside this trusted-operator contract.

Reproduce the committed nine seed identities with fresh Keycloak state and
separately supplied passwords. Check subjects, enabled state, effective claims,
client settings and mappers; preserve business directory rows and attribution.
Sessions, signing keys and unsaved browser data are not copied. Authorization
reflects the backup-time data; this is not organizational revocation sync.

Use separate installed-Chrome profiles and fixed loopback-only proxies for the
two canonical origins. The source and target portal ports are 18090 and 18091;
8080 remains untouched. Reject CONNECT and authority/Host disagreement.

Bundles, journals, browser profiles and staging copies belong in a mode-0700
private directory outside every repository/build context. Files are mode 0600.
No encryption, secure deletion, off-host durability, cross-version restore,
clinical-data approval or production disaster-recovery claim is made. The
operator owns disk protection and disposal of every retained copy and volume.
