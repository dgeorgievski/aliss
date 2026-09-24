FROM python:3.13.12-alpine3.23@sha256:bb1f2fdb1065c85468775c9d680dcd344f6442a2d1181ef7916b60a623f11d40
RUN pip install --no-cache-dir pydicom==3.0.1
COPY prepare_public.py /workspace/scripts/imaging/prepare_public.py
ENV PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python", "/workspace/scripts/imaging/prepare_public.py"]
