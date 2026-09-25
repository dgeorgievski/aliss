"""Bounded Part 10 ingestion validation; never decode or modify pixel data."""
import hashlib
import json
import re
import resource
import sys
import warnings
from pathlib import Path

MAX_FILE = 12 * 1024 * 1024
MAX_TOTAL = 64 * 1024 * 1024
SOPS = {"1.2.840.10008.5.1.4.1.1.1": "CR", "1.2.840.10008.5.1.4.1.1.1.1": "DX"}
SYNTAXES = {"1.2.840.10008.1.2", "1.2.840.10008.1.2.1"}


class Rejected(Exception):
    pass


def reject(code):
    raise Rejected(code)


def uid(value):
    value = str(value or "")
    if len(value) > 64 or not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))+", value):
        reject("invalid_dicom")
    return value


def metadata_bound(dataset, depth=0, count=None):
    count = [0] if count is None else count
    if depth > 8:
        reject("upload_limits")
    for element in dataset:
        count[0] += 1
        if count[0] > 4096:
            reject("upload_limits")
        if element.VR == "SQ":
            if len(element.value) > 64:
                reject("upload_limits")
            for item in element.value:
                metadata_bound(item, depth + 1, count)


def validate(directory):
    try:
        return _validate(directory)
    except Rejected:
        raise
    except Exception:
        reject("invalid_dicom")


def _validate(directory):
    import pydicom
    from pydicom import config
    config.settings.reading_validation_mode = config.RAISE
    paths = sorted(Path(directory).iterdir())
    if not 1 <= len(paths) <= 16:
        reject("upload_limits")
    total = 0
    for path in paths:
        if path.is_symlink() or not path.is_file() or not re.fullmatch(r"[0-9]+(?:\.dcm)?", path.name):
            reject("invalid_dicom")
        size = path.stat().st_size
        if not 132 <= size <= MAX_FILE:
            reject("upload_limits")
        total += size
    if total > MAX_TOTAL:
        reject("upload_limits")
    manifest, seen, series = [], set(), {}
    study = identity = None
    metadata_bytes = 0
    for path in paths:
        data = path.read_bytes()
        if data[128:132] != b"DICM":
            reject("invalid_dicom")
        ds = pydicom.dcmread(path, force=False)
        meta = ds.file_meta
        if str(meta.get("TransferSyntaxUID")) not in SYNTAXES:
            reject("unsupported_dicom")
        sop = uid(ds.get("SOPClassUID"))
        instance = uid(ds.get("SOPInstanceUID"))
        current_study = uid(ds.get("StudyInstanceUID"))
        current_series = uid(ds.get("SeriesInstanceUID"))
        if uid(meta.get("MediaStorageSOPClassUID")) != sop or uid(meta.get("MediaStorageSOPInstanceUID")) != instance:
            reject("invalid_dicom")
        if sop not in SOPS or str(meta.get("TransferSyntaxUID")) not in SYNTAXES or str(ds.get("Modality")) != SOPS[sop]:
            reject("unsupported_dicom")
        if study is not None and current_study != study:
            reject("mixed_studies")
        study = current_study
        # Compare identity internally; never emit patient or examination attributes.
        current_identity = tuple(str(ds.get(k, "")) for k in ("PatientID", "IssuerOfPatientID", "PatientName", "PatientBirthDate", "PatientSex", "StudyDate", "StudyTime", "AccessionNumber", "StudyID"))
        if identity is not None and identity != current_identity:
            reject("inconsistent_metadata")
        identity = current_identity
        series_identity = (sop, str(ds.get("Modality")), str(ds.get("SeriesNumber", "")), str(ds.get("SeriesDescription", "")), str(ds.get("BodyPartExamined", "")))
        if current_series in series and series[current_series] != series_identity:
            reject("inconsistent_metadata")
        series[current_series] = series_identity
        if instance in seen:
            reject("duplicate_instance")
        seen.add(instance)
        rows, columns = int(ds.get("Rows", 0)), int(ds.get("Columns", 0))
        bits, stored = int(ds.get("BitsAllocated", 0)), int(ds.get("BitsStored", 0))
        if (int(ds.get("NumberOfFrames", 1)) != 1 or int(ds.get("SamplesPerPixel", 0)) != 1
                or str(ds.get("PhotometricInterpretation", "")) not in {"MONOCHROME1", "MONOCHROME2"}
                or bits not in {8, 16} or int(ds.get("PixelRepresentation", -1)) != 0):
            reject("unsupported_dicom")
        if rows <= 0 or columns <= 0 or not 1 <= stored <= bits or int(ds.get("HighBit", -1)) != stored - 1:
            reject("invalid_dicom")
        expected = rows * columns * (bits // 8)
        pixels = ds.get("PixelData")
        if expected > MAX_FILE:
            reject("upload_limits")
        if not isinstance(pixels, bytes) or len(pixels) != expected + expected % 2 or (expected % 2 and pixels[-1] != 0):
            reject("invalid_dicom")
        if 0x7FE00008 in ds or 0x7FE00009 in ds:
            reject("unsupported_dicom")
        if ds[0x7FE00010].is_undefined_length:
            reject("unsupported_dicom")
        del ds.PixelData
        metadata_bound(ds)
        # Leave substantial room under the viewer's 2 MiB metadata response cap.
        metadata_bytes += len(ds.to_json().encode("utf-8"))
        if metadata_bytes > 1024 * 1024:
            reject("upload_limits")
        manifest.append({"file": path.name, "seriesUid": current_series, "instanceUid": instance, "sha256": hashlib.sha256(data).hexdigest()})
    if study in series or study in seen or seen.intersection(series):
        reject("inconsistent_metadata")
    return {"studyUid": study, "instances": manifest}


def main():
    # Parent also imposes a wall-clock deadline and bounded stdout capture.
    try:
        if sys.platform == "linux":
            resource.setrlimit(resource.RLIMIT_AS, (384 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        warnings.simplefilter("error")
        if len(sys.argv) != 2:
            reject("invalid_dicom")
        result = validate(sys.argv[1])
        status = 0
    except Rejected as error:
        result, status = {"error": str(error)}, 1
    except BaseException:
        result, status = {"error": "invalid_dicom"}, 1
    print(json.dumps(result, separators=(",", ":")))
    return status


if __name__ == "__main__":
    sys.exit(main())
