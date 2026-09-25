"""Focused synthetic validation checks; run with the pinned parser environment."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import pydicom
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.sequence import Sequence
from pydicom.uid import ExplicitVRLittleEndian, ImplicitVRLittleEndian

ROOT = Path(__file__).resolve().parents[3]
HELPER = ROOT / "services/case-api/src/Aliss.CaseApi/validate_upload.py"
spec = importlib.util.spec_from_file_location("upload_validator", HELPER)
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)


def fixture(path, number=1, **changes):
    meta = FileMetaDataset()
    meta.TransferSyntaxUID = ExplicitVRLittleEndian
    meta.MediaStorageSOPClassUID = "1.2.840.10008.5.1.4.1.1.1"
    meta.MediaStorageSOPInstanceUID = f"2.25.{100 + number}"
    ds = FileDataset(str(path), {}, file_meta=meta, preamble=b"\0" * 128)
    values = dict(SOPClassUID=meta.MediaStorageSOPClassUID, SOPInstanceUID=meta.MediaStorageSOPInstanceUID,
                  StudyInstanceUID="2.25.1", SeriesInstanceUID="2.25.2", PatientID="SYNTHETIC",
                  PatientName="Synthetic^Only", Modality="CR", Rows=4, Columns=4,
                  SamplesPerPixel=1, PhotometricInterpretation="MONOCHROME2", BitsAllocated=16,
                  BitsStored=12, HighBit=11, PixelRepresentation=0, PixelData=b"\0" * 32)
    values.update(changes)
    for key, value in values.items():
        setattr(ds, key, value)
    ds.save_as(path, enforce_file_format=True)
    return ds


class Validation(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.file = self.directory / "0.dcm"

    def rejected(self, code):
        with self.assertRaisesRegex(validator.Rejected, f"^{code}$"):
            validator.validate(self.directory)

    def test_multi_instance_preserves_bytes_and_hashes(self):
        fixture(self.file)
        fixture(self.directory / "1.dcm", 2)
        before = [p.read_bytes() for p in sorted(self.directory.iterdir())]
        manifest = validator.validate(self.directory)
        self.assertEqual(2, len(manifest["instances"]))
        self.assertEqual([hashlib.sha256(v).hexdigest() for v in before], [i["sha256"] for i in manifest["instances"]])
        self.assertEqual(before, [p.read_bytes() for p in sorted(self.directory.iterdir())])

    def test_supported_implicit_dx_monochrome1_unsigned8(self):
        ds = fixture(self.file, SOPClassUID="1.2.840.10008.5.1.4.1.1.1.1", Modality="DX", BitsAllocated=8,
                     BitsStored=8, HighBit=7, PixelData=b"\0" * 16, PhotometricInterpretation="MONOCHROME1")
        ds.file_meta.TransferSyntaxUID = ImplicitVRLittleEndian
        ds.save_as(self.file, enforce_file_format=True)
        self.assertEqual(1, len(validator.validate(self.directory)["instances"]))

    def test_one_invalid_file_rejects_entire_batch(self):
        fixture(self.file)
        (self.directory / "1.dcm").write_bytes(b"x" * 200)
        self.rejected("invalid_dicom")

    def test_mixed_studies(self):
        fixture(self.file)
        fixture(self.directory / "1.dcm", 2, StudyInstanceUID="2.25.9")
        self.rejected("mixed_studies")

    def test_patient_and_series_inconsistency(self):
        for changes in ({"PatientID": "OTHER_SYNTHETIC"}, {"SeriesNumber": 7}):
            fixture(self.file)
            fixture(self.directory / "1.dcm", 2, **changes)
            self.rejected("inconsistent_metadata")

    def test_duplicate_sop(self):
        fixture(self.file)
        shutil.copyfile(self.file, self.directory / "1.dcm")
        self.rejected("duplicate_instance")

    def test_unsupported_pixels_and_modality(self):
        for changes in ({"Modality": "CT"}, {"NumberOfFrames": 2}, {"SamplesPerPixel": 3},
                        {"PixelRepresentation": 1}, {"PhotometricInterpretation": "RGB"}):
            fixture(self.file, **changes)
            self.rejected("unsupported_dicom")

    def test_unsupported_transfer_syntax_and_sop(self):
        fixture(self.file)
        raw = self.file.read_bytes()
        self.file.write_bytes(raw.replace(b"1.2.840.10008.1.2.1", b"1.2.840.10008.1.2.2"))
        self.rejected("unsupported_dicom")
        fixture(self.file, SOPClassUID="1.2.840.10008.5.1.4.1.1.2", Modality="CT")
        self.rejected("unsupported_dicom")

    def test_cross_level_uid_collision(self):
        fixture(self.file, SeriesInstanceUID="2.25.1")
        self.rejected("inconsistent_metadata")

    def test_invalid_pixel_lengths_and_fields(self):
        for changes in ({"PixelData": b"\0" * 30}, {"HighBit": 15}, {"Rows": 0}, {"BitsStored": 17}):
            fixture(self.file, **changes)
            self.rejected("invalid_dicom")

    def test_meta_sop_mismatch_and_uid_grammar(self):
        fixture(self.file)
        raw = self.file.read_bytes()
        self.file.write_bytes(raw.replace(b"2.25.101", b"2.25.102", 1))
        self.rejected("invalid_dicom")
        self.file.write_bytes(raw.replace(b"2.25.101", b"2.25.01 "))
        self.rejected("invalid_dicom")

    def test_count_and_actual_file_limits(self):
        self.rejected("upload_limits")
        for n in range(17):
            fixture(self.directory / f"{n}.dcm", n + 1)
        self.rejected("upload_limits")
        for path in self.directory.iterdir():
            path.unlink()
        with self.file.open("wb") as stream:
            stream.truncate(validator.MAX_FILE + 1)
        self.rejected("upload_limits")

    def test_total_limit_before_parser(self):
        for n in range(6):
            with (self.directory / f"{n}.dcm").open("wb") as stream:
                stream.truncate(validator.MAX_FILE)
        self.rejected("upload_limits")

    def test_sequence_and_metadata_bounds(self):
        ds = fixture(self.file)
        ds.ReferencedStudySequence = Sequence([pydicom.Dataset() for _ in range(65)])
        ds.save_as(self.file, enforce_file_format=True)
        self.rejected("upload_limits")
        ds = fixture(self.file)
        ds.add_new(0x00111010, "OB", b"X" * (1024 * 1024))
        ds.save_as(self.file, enforce_file_format=True)
        self.rejected("upload_limits")

    def test_symlink_and_untrusted_names(self):
        fixture(self.directory / "patient.dcm")
        self.rejected("invalid_dicom")
        (self.directory / "patient.dcm").unlink()
        self.file.symlink_to(HELPER)
        self.rejected("invalid_dicom")

    def test_safe_cli_errors(self):
        self.file.write_bytes(b"sensitive-looking-content" * 10)
        result = subprocess.run([sys.executable, str(HELPER), str(self.directory)], capture_output=True, text=True)
        self.assertEqual(1, result.returncode)
        self.assertEqual({"error": "invalid_dicom"}, json.loads(result.stdout))
        self.assertEqual("", result.stderr)

    @unittest.skipUnless((ROOT / ".local/public-radiograph/radiograph.dcm").exists(), "approved local derivative unavailable")
    def test_approved_public_derivative_preserved(self):
        source = ROOT / ".local/public-radiograph/radiograph.dcm"
        shutil.copyfile(source, self.file)
        self.assertEqual("MONOCHROME1", pydicom.dcmread(self.file).PhotometricInterpretation)
        result = validator.validate(self.directory)
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), result["instances"][0]["sha256"])


if __name__ == "__main__":
    unittest.main()
