"""Read-only bounded logical Orthanc inventory, runs on the private imaging network."""
import base64
import hashlib
import json
import sys
import urllib.request
try:
    config=json.load(sys.stdin)
    auth=base64.b64encode(('aliss:'+config['password']).encode()).decode()
    def get(path, binary=False):
        request=urllib.request.Request('http://orthanc:8042'+path,headers={'Authorization':'Basic '+auth})
        with urllib.request.urlopen(request,timeout=20) as r:
            value=r.read(64*1024*1024+1)
            assert len(value)<=64*1024*1024
        return value if binary else json.loads(value)
    jobs=get('/jobs?expand')
    assert not any(j['State'] in ('Pending','Running','Retry') for j in jobs)
    result={}
    total=0
    for kind in ('studies','series','instances'):
        ids=get('/'+kind)
        assert len(ids)<=20000
        result[kind]={}
        for opaque in sorted(ids):
            obj=get('/'+kind+'/'+opaque)
            if kind=='instances':
                data=get('/instances/'+opaque+'/file',True)
                total+=len(data);assert total<=512*1024*1024
                obj={'ParentSeries':obj['ParentSeries'],'MainDicomTags':obj['MainDicomTags'],
                     'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}
            elif kind=='series':
                obj={k:obj[k] for k in ('ParentStudy','Instances','MainDicomTags')}
                obj['Instances'].sort()
            else:
                obj={k:obj[k] for k in ('Series','MainDicomTags')};obj['Series'].sort()
            result[kind][opaque]=obj
    print(json.dumps(result,sort_keys=True))
except Exception:sys.exit(1)
