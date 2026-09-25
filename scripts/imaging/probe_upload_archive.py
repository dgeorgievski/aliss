"""Read-only local test probe: accepts synthetic study UID, emits hashes only."""
import base64
import hashlib
import json
import os
import sys
import urllib.request

study = json.load(sys.stdin)['studyUid']
assert study.startswith('2.25.') and all(c.isdigit() or c == '.' for c in study)
auth = base64.b64encode((os.environ['Imaging__Username'] + ':' + os.environ['Imaging__Password']).encode()).decode()
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def request(path, body=None):
    req = urllib.request.Request('http://orthanc:8042' + path, data=body, headers={'Authorization': 'Basic ' + auth})
    with opener.open(req, timeout=10) as response:
        return response.read()

matches = json.loads(request('/tools/lookup', study.encode()))
assert len(matches) <= 1
hashes = []
if matches:
    assert matches[0]['Type'] == 'Study'
    for instance in json.loads(request('/studies/' + matches[0]['ID'] + '/instances')):
        hashes.append(hashlib.sha256(request('/instances/' + instance['ID'] + '/file')).hexdigest())
print(json.dumps(sorted(hashes)))
