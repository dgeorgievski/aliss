"""One bounded SIGTERM backup interruption on an already registered issue33 source."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'scripts/recovery'))
from runtime import Runtime
from private import require,write,read
from process import ENV
os.umask(0o077)
control=Path(sys.argv[1]);project=sys.argv[2];env_file=Path(sys.argv[3])
r=Runtime(control,project,env_file)
require(r.role=='source','source-only')
initial=r.verify();known=set(control.glob('*.journal.json'))
child=subprocess.Popen([sys.executable,str(ROOT/'scripts/recover-local.py'),'backup','--control',str(control),'--project',project,'--env-file',str(env_file)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=ENV)
try:
    deadline=time.monotonic()+120
    while time.monotonic()<deadline:
        require(child.poll() is None,'backup-finished-before-interruption')
        state=r.objects('inspect',initial['api']['Id'])[0]['State']
        if not state['Running']:
            child.send_signal(signal.SIGTERM)
            break
        time.sleep(.2)
    else:raise RuntimeError('interruption-window-timeout')
    require(child.wait(timeout=210)!=0,'interruption-exit')
    created=set(control.glob('*.journal.json'))-known
    require(len(created)==1,'interruption-journal')
    journal=next(iter(created));record=read(journal)
    require(record['recovered'] and record['capture']=='FAILED','interruption-recovery')
    operation=journal.name.split('.')[0]
    require((control/(operation+'.partial')).is_dir() and not (control/operation).exists(),'interruption-publication')
    current=r.verify()
    require(all(o['Id']==initial[s]['Id'] and o['State']['Running']==initial[s]['State']['Running'] for s,o in current.items()),'interruption-preservation')
    write(control/('interruption-'+operation+'.json'),{'journal':journal.name,'exit':child.returncode,'recovered':True,'complete':False,'signal':'SIGTERM'})
    print('PASS live interrupted backup: nonzero exit, incomplete bundle, original source IDs/states recovered')
finally:
    if child.poll() is None:
        child.send_signal(signal.SIGTERM)
        child.wait(timeout=210)
