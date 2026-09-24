#!/usr/bin/env python3
"""Exact synthetic metadata/secret canary scan; emits categories only."""
import json, pathlib, subprocess, sys
root=pathlib.Path(__file__).resolve().parents[2]
values={}
for line in (root/'deploy/local/.env').read_text().splitlines():
    if '=' in line and not line.startswith('#'):
        k,v=line.split('=',1)
        if v and any(word in k for word in ['PASSWORD','SECRET','CURSOR_KEY']): values[k]=v.strip("'\"")
manifest=json.loads((root/'fixtures/xray/synthetic/manifest.json').read_text())
for i,study in enumerate(manifest['studies']):
    values[f'study-{i}']=study['study_uid']
    values[f'series-{i}']=study['series_uid']
    for j,instance in enumerate(study['instances']): values[f'instance-{i}-{j}']=instance['instance_uid']
logs=subprocess.run([str(root/'scripts/compose-local.sh'),'logs','--no-color'],cwd=root,capture_output=True,text=True,timeout=30)
if logs.returncode: print('imaging-privacy-fail reason=log-read');sys.exit(1)
for name,value in values.items():
    if value and value in logs.stdout: print('imaging-privacy-fail source=service category='+name);sys.exit(1)
for path in sys.argv[1:]:
    data=pathlib.Path(path).read_text()
    if any(v in data for v in values.values()): print('imaging-privacy-fail source=retained-test');sys.exit(1)
print('imaging-privacy-pass all-compose-services=true synthetic-identifiers=true configured-secrets=true retained-test-artifacts='+str(len(sys.argv)-1))
