# Public dataset radiograph with demo metadata

This opt-in fixture retains real medical image pixels. It is **not synthetic**,
not diagnostic validation, and not a comprehensive de-identification certification.
The source is kept unchanged locally; no DICOM binary is committed or redistributed.

## Source and terms

Desai, S., Baghal, A., Wongsurawat, T., Al-Shukri, S., Gates, K., Farmer, P.,
Rutherford, M., Blake, G.D., Nolan, T., Powell, T., Sexton, K., Bennett, W.,
Prior, F. (2020). *Data from Chest Imaging with Clinical and Genomic Correlates
Representing a Rural COVID-19 Positive Population* [Data set]. The Cancer
Imaging Archive. <https://doi.org/10.7937/tcia.2020.py71-5978>.

Collection: [COVID-19-AR](https://www.cancerimagingarchive.net/collection/covid-19-ar/).
Image license: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
Source series folder: `1001-00046`. Collection attribution/license reviewed for
this local use on 2026-09-24; no endorsement is implied. Any later redistribution
must preserve attribution, license link and identification of changes, and obtain
its own project authorization.

## Preparation version 1

`manifest.json` records source and derivative SHA-256, fixed replacement hierarchy,
opaque catalog identity and expected display metadata. `prepare_public.py` hashes
before parsing and reconstructs a new allowlisted dataset/file meta with pydicom
3.0.1. It preserves exact uncompressed pixel bytes and MONOCHROME1 display fields,
including original spacing, window/rescale and positioning fields. It does not
invert pixels. It creates fictional patient/workflow identity and dates, replaces
identity UIDs deterministically, and discards source private elements, unnecessary
sequences/references, institution/device details, source identifiers, dates and
free text. Standard SOP Class/transfer-syntax UIDs remain unchanged. Retained
references requiring UID remapping: none. The empty new preamble contains no source
content. No de-identification or absent-burned-in-annotation assertion is invented.

Independent pre-import review found no visible identifying burned-in text; visible
positioning text (R, AP, Portable, UPRIGHT) remains. Anatomy and public-source
linkage remain. This limited review cannot certify irreversible anonymization.

See [the demo runbook](../../../docs/runbooks/public-radiograph-demo.md).
