# X-ray test fixtures

This directory is for approved, de-identified CR/DX engineering fixtures only.

- `approved`: studies cleared for POC use
- `negative`: deliberately malformed or unsupported test inputs
- `manifests`: provenance, checksums, SOP classes, and expected test behavior

DICOM binaries are ignored by default. Add an explicit exception to `.gitignore`
only after de-identification review and written approval. Synthetic fixtures are
preferred.
