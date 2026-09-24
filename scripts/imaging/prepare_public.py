#!/usr/bin/env python3
"""Checksum-locked reconstruction of one reviewed public radiograph, never general de-identification."""
import argparse
import copy
import hashlib
import io
import json
from pathlib import Path
import tempfile
import uuid

import pydicom
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import ImplicitVRLittleEndian

MANIFEST = Path(__file__).resolve().parents[2] / 'fixtures/xray/public-radiograph/manifest.json'
SOURCE_SHA256 = '421e44fded1054b19be582688b7359a39b33d59fc6fbb630c9e9dd45e0ef1c7d'
# This list is specific to the reviewed source. No sequences, device or source identity fields.
RETAIN = ('SOPClassUID', 'Modality', 'SamplesPerPixel', 'PhotometricInterpretation',
          'Rows', 'Columns', 'BitsAllocated', 'BitsStored', 'HighBit', 'PixelRepresentation',
          'WindowCenter', 'WindowWidth', 'RescaleIntercept', 'RescaleSlope', 'RescaleType',
          'PixelSpacing', 'ImagerPixelSpacing', 'PatientOrientation', 'Laterality',
          'ViewPosition', 'LossyImageCompression', 'PixelData')

def replacement_uid(kind):
    return '2.25.' + str(uuid.uuid5(uuid.NAMESPACE_URL, 'https://aliss.invalid/fixture/covid-19-ar/v1/' + kind).int)

def reconstruct(data):
    if len(data) > 8 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise ValueError('Input checksum or size mismatch')
    source = pydicom.dcmread(io.BytesIO(data))
    expected = {'Modality':'CR', 'SOPClassUID':'1.2.840.10008.5.1.4.1.1.1',
                'Rows':2140, 'Columns':1760, 'PhotometricInterpretation':'MONOCHROME1',
                'SamplesPerPixel':1, 'BitsAllocated':16, 'BitsStored':10, 'HighBit':9,
                'PixelRepresentation':0}
    if any(getattr(source, key, None) != value for key, value in expected.items()):
        raise ValueError('Unexpected source structure')
    if source.file_meta.TransferSyntaxUID != ImplicitVRLittleEndian or int(source.get('NumberOfFrames', 1)) != 1 or len(source.PixelData) != 7532800:
        raise ValueError('Unexpected source encoding')
    meta = FileMetaDataset()
    meta.MediaStorageSOPClassUID = source.SOPClassUID
    meta.MediaStorageSOPInstanceUID = replacement_uid('instance')
    meta.TransferSyntaxUID = ImplicitVRLittleEndian
    meta.ImplementationClassUID = replacement_uid('implementation')
    meta.ImplementationVersionName = 'ALISS_DEMO_1'
    result = FileDataset(None, {}, file_meta=meta, preamble=b'\0' * 128)
    for keyword in RETAIN:
        if keyword in source:
            result.add(copy.deepcopy(source.data_element(keyword)))
    fictional = {'PatientName':'DEMO^RADIOGRAPH', 'PatientID':'ALISS-DEMO-19',
                 'PatientBirthDate':'', 'PatientSex':'', 'AccessionNumber':'DEMO19',
                 'StudyDate':'20000101', 'SeriesDate':'20000101', 'ContentDate':'20000101',
                 'StudyTime':'120000', 'SeriesTime':'120000', 'ContentTime':'120000',
                 'StudyID':'DEMO19', 'SeriesNumber':1, 'InstanceNumber':1,
                 'StudyDescription':'Public dataset radiograph with demo metadata',
                 'SeriesDescription':'Public dataset radiograph with demo metadata',
                 'ReferringPhysicianName':'', 'StudyInstanceUID':replacement_uid('study'),
                 'SeriesInstanceUID':replacement_uid('series'), 'SOPInstanceUID':replacement_uid('instance')}
    for keyword, value in fictional.items():
        setattr(result, keyword, value)
    output = io.BytesIO()
    pydicom.dcmwrite(output, result, enforce_file_format=True)
    return output.getvalue()

def prepare(source, destination, manifest):
    if source.resolve() == destination.resolve() or (destination.exists() and source.samefile(destination)):
        raise ValueError('Source must remain separate')
    destination.unlink(missing_ok=True)
    with source.open('rb') as handle:
        data = handle.read(8 * 1024 * 1024 + 1)
    derivative = reconstruct(data)
    expected = manifest['studies'][0]['instances'][0]['sha256']
    if hashlib.sha256(derivative).hexdigest() != expected:
        raise ValueError('Derivative checksum mismatch')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            handle.write(derivative)
            handle.flush()
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
    return hashlib.sha256(derivative).hexdigest()

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        checksum = prepare(args.source, args.output, json.loads(MANIFEST.read_text()))
        print('Prepared public-dataset radiograph with demo metadata; sha256=' + checksum)
    except Exception:
        raise SystemExit('Public radiograph preparation failed; derivative withheld') from None
