#!/usr/bin/env python3
"""Issue33 trusted local recovery. See docs/runbooks/local-recovery.md."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import signal
import re
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
sys.path.insert(0,str(Path(__file__).resolve().parent/'recovery'))
from private import *
from runtime import Runtime, ROOT, TABLES, canonical, sha
from process import run, ENV
from integrity import identity, database, archive, HELPER

@contextlib.contextmanager
def frozen(runtime):
    cid=runtime.verify()['postgres']['Id']
    sql=("set lock_timeout='5s'; set idle_in_transaction_session_timeout='240s'; begin; "
         "select pg_advisory_xact_lock(250019); lock table "+','.join(TABLES)+" in share mode; select 'LOCKED';\n")
    child=subprocess.Popen(['docker','--context','colima','exec','-i',cid,'psql','-X','-qAt','-U','aliss_app','-d','aliss','-v','ON_ERROR_STOP=1'],
                           stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=ENV)
    import selectors
    selector=selectors.DefaultSelector();selector.register(child.stdout,selectors.EVENT_READ)
    try:
        child.stdin.write(sql.encode());child.stdin.flush()
        deadline=time.monotonic()+15;seen=b''
        while b'LOCKED\n' not in seen:
            require(time.monotonic()<deadline and child.poll() is None,'lock-acquisition')
            if selector.select(.1):seen+=os.read(child.stdout.fileno(),1024)
            require(len(seen)<4096,'lock-output')
        yield lambda: require(child.poll() is None,'lock-lost')
    finally:
        selector.close()
        child.stdin.close()
        try:child.wait(timeout=10)
        except subprocess.TimeoutExpired:child.kill();child.wait()
        child.stdout.close()

def compatibility(runtime):
    versions=json.loads(runtime.sql("select json_build_object('server',current_setting('server_version'),'encoding',current_setting('server_encoding'),'collation',datcollate,'ctype',datctype) from pg_database where datname=current_database();"))
    images=runtime.objects('image','inspect',*[r['image'] for r in runtime.registration['containers'].values()],HELPER)
    provenance={o['Id']:{'digests':o.get('RepoDigests',[]),'os':o['Os'],'architecture':o['Architecture']} for o in images}
    return {'database':versions,'image_provenance':provenance,'commit':run(['git','-C',str(ROOT),'rev-parse','HEAD']).decode().strip(),
            'migrations':{p.name:sha(p.read_bytes()) for p in sorted((ROOT/'deploy/local/postgres').glob('*.sql'))},
            'realm':sha((ROOT/'deploy/local/keycloak/realm-aliss.json').read_bytes()),
            'images':{s:r['image'] for s,r in runtime.registration['containers'].items()},
            'helper':runtime.objects('image','inspect',HELPER)[0]['Id']}

def cold_archive(runtime, path, load=False):
    obj=runtime.verify()['orthanc']
    require(not obj['State']['Running'],'archive-running')
    volume=next(m['Name'] for m in obj['Mounts'] if m['Destination']=='/var/lib/orthanc/db')
    image=runtime.registration['containers']['postgres']['image']
    if load:
        archive_inventory(path)
        with open_private(path) as stream:
            runtime.helper(image,['tar','-xf','-','-C','/archive','--no-same-owner','--no-same-permissions'],
                           mount=(volume,False),data=stream.read(MAX_COMPONENT+1),limit=1024*1024)
    else:
        with open(path,'xb') as stream:
            runtime.helper(image,['tar','-cf','-','-C','/archive','.'],
                           mount=(volume,True),output=stream,limit=MAX_COMPONENT)
            stream.flush();os.fsync(stream.fileno())
        path.chmod(0o600)
        archive_inventory(path)

def recover(runtime, journal):
    if hasattr(runtime,'cleanup_helpers'):runtime.cleanup_helpers()
    record=read(journal)
    require(record['project']==runtime.project,'journal-project')
    current=runtime.verify()
    require({s:o['Id'] for s,o in current.items()}==record['ids'],'journal-container-drift')
    for service in ('orthanc','api','portal'):
        if record['running'][service] and not current[service]['State']['Running']:
            runtime.mutate('start',service)
    current=runtime.verify()
    require(all(o['State']['Running']==record['running'][s] for s,o in current.items()),'source-recovery-state')
    record['recovered']=True;record['finished']=time.time();write(journal,record)

def backup(runtime):
    require(runtime.role=='source' and runtime.registration['state']=='READY','source-not-ready')
    current=runtime.verify()
    require(all(o['State']['Running'] for o in current.values()),'source-not-running')
    runtime.capacity()
    ids=identity(runtime)
    compatible=compatibility(runtime)
    operation=uuid.uuid4().hex
    directory=runtime.control/(operation+'.partial');directory.mkdir(mode=0o700)
    journal=runtime.control/(operation+'.journal.json')
    write(journal,{'project':runtime.project,'ids':{s:o['Id'] for s,o in current.items()},
                   'running':{s:o['State']['Running'] for s,o in current.items()},'started':time.time(),'recovered':False})
    try:
        runtime.mutate('stop','portal')
        runtime.mutate('stop','api')
        require(runtime.sql("select count(*) from pg_stat_activity where datname='aliss' and pid<>pg_backend_pid();").strip()==b'0','database-writers')
        with frozen(runtime) as held:
            require(runtime.sql("select count(*) from study_uploads where status not in ('ready','failed');").strip()==b'0','nonterminal-upload')
            logical=archive(runtime)
            evidence=database(runtime,ids,logical)
            evidence['logical_archive']=logical
            runtime.mutate('stop','orthanc')
            cold_archive(runtime,directory/'orthanc.tar')
            evidence['archive']=archive_inventory(directory/'orthanc.tar')
            with open(directory/'postgres.dump','xb') as stream:
                runtime.exec('postgres','pg_dump','-U','aliss_app','-d','aliss','--format=custom',output=stream,limit=MAX_COMPONENT)
                stream.flush();os.fsync(stream.fileno())
            held()
            write(directory/'identity.json',ids)
            write(directory/'integrity.json',evidence)
            manifest={'format':1,'operation':operation,'created':datetime.now(timezone.utc).isoformat(),'compatibility':compatible,
                      'components':{n:digest(directory/n) for n in COMPONENTS}}
            write(directory/'manifest.json',manifest)
    except BaseException:
        record=read(journal);record['capture']='FAILED';write(journal,record)
        raise
    finally:
        try:
            recover(runtime,journal)
        except BaseException:
            record=read(journal);record['recovered']=False;write(journal,record)
            print('RECOVERY_REQUIRED journal='+journal.name,file=sys.stderr)
            raise
    record=read(journal);record['capture']='CAPTURED';write(journal,record)
    fingerprint=digest(directory/'manifest.json')['sha256']
    trusted_path=runtime.control/'trusted.json'
    trusted=read(trusted_path) if trusted_path.exists() else {}
    trusted[operation]=fingerprint;write(trusted_path,trusted)
    write(directory/'COMPLETE',fingerprint.encode())
    final=runtime.control/operation
    require(not final.exists(),'bundle-exists')
    directory.rename(final);sync_dir(runtime.control)
    print('COMPLETE operation='+operation)

def main():
    os.umask(0o077)
    def interrupted(signum, frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, interrupted)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['prepare-source','backup','restore','recover-source','start','inspect'])
    parser.add_argument('--control',required=True,type=Path)
    parser.add_argument('--project',required=True)
    parser.add_argument('--env-file',required=True,type=Path)
    parser.add_argument('--bundle',type=Path)
    parser.add_argument('--journal',type=Path)
    args=parser.parse_args()
    control=private_dir(args.control)
    require(ROOT not in control.parents and not str(control).startswith(str(ROOT.parents[1])),'control-in-repository')
    runtime=Runtime(control,args.project,args.env_file)
    with lock(control,'recovery'), lock(control,args.project):
        if args.action=='inspect':
            require(runtime.registration['state']=='READY','runtime-not-ready')
            current=runtime.verify()
            require(all(o['State']['Running'] for o in current.values()),'runtime-not-running')
            print('VERIFIED '+runtime.project+' loopback='+str(runtime.port))
        elif args.action=='prepare-source':
            require(runtime.role=='source','source-required')
            runtime.provision()
            runtime.mutate('start','postgres')
            for p in sorted((ROOT/'deploy/local/postgres').glob('*.sql')):runtime.sql(p.read_text())
            runtime.mutate('start','orthanc');runtime.mutate('start','keycloak')
            identity(runtime,seed=True)
            runtime.state('RECONCILED');runtime.start_ingress()
            print('READY source')
        elif args.action=='backup':backup(runtime)
        elif args.action=='recover-source':
            require(args.journal is not None and args.journal.parent==control,'journal-required')
            recover(runtime,args.journal);print('RECOVERED source')
        elif args.action=='restore':
            require(runtime.role=='target' and args.bundle is not None,'target-required')
            bundle=private_dir(args.bundle)
            manifest=read(bundle/'manifest.json')
            # Exact locally registered lineage, not self-declared provenance.
            source_paths=list(control.glob('aliss33-source-*.json'))
            source_paths=[p for p in source_paths if re.fullmatch(r'aliss33-source-[a-z0-9]{8}\.json',p.name)]
            require(len(source_paths)==1,'source-registration')
            source=Runtime(control,source_paths[0].stem,args.env_file)
            expected=compatibility(source)
            validate_bundle(bundle,expected,read(control/'trusted.json'))
            runtime.absent()
            source.capacity()
            bundle=stage_bundle(bundle,control/(runtime.project+'.staging'),expected,read(control/'trusted.json'))
            runtime.provision(expected['images'])
            with runtime.ingress_guard():
                runtime.mutate('start','postgres')
                require(runtime.sql("select count(*) from pg_tables where schemaname='public';").strip()==b'0','target-not-empty')
                with open_private(bundle/'postgres.dump') as f:
                    runtime.exec('postgres','pg_restore','-U','aliss_app','-d','aliss','--exit-on-error','--single-transaction','--no-owner',data=f.read(MAX_COMPONENT+1))
                cold_archive(runtime,bundle/'orthanc.tar',load=True)
                restored=control/(runtime.project+'.cold.tar');cold_archive(runtime,restored)
                require(archive_inventory(restored)==read(bundle/'integrity.json')['archive'],'archive-mismatch')
                runtime.mutate('start','orthanc');runtime.mutate('start','keycloak')
                identities=identity(runtime,seed=True)
                require(identities==read(bundle/'identity.json'),'identity-mismatch')
                logical=archive(runtime)
                evidence=database(runtime,identities,logical);evidence['archive']=archive_inventory(restored)
                evidence['logical_archive']=logical
                require(evidence==read(bundle/'integrity.json'),'integrity-mismatch')
                write(control/(runtime.project+'.reconciliation.json'),evidence)
                runtime.state('RECONCILED');runtime.start_ingress()
                print('READY restored target')
        elif args.action=='start':
            require(runtime.registration['state']=='READY','target-not-ready')
            # Include initial closure and all poststart work in the guard.
            with runtime.ingress_guard():
                for service in ('portal','api'):
                    if runtime.verify()[service]['State']['Running']:runtime.mutate('stop',service)
                runtime.state('VERIFYING')
                for service in ('postgres','orthanc','keycloak'):runtime.mutate('start',service)
                identities=identity(runtime)
                database(runtime,identities,archive(runtime))
                runtime.state('RECONCILED');runtime.start_ingress()

if __name__=='__main__':
    try:main()
    except Refused as error:
        print('REFUSED '+str(error),file=sys.stderr)
        sys.exit(1)
    except (OSError,ValueError,KeyError,TypeError,RuntimeError,KeyboardInterrupt):
        print('REFUSED recovery operation; inspect private journal/registration; recovery may be required.',file=sys.stderr)
        sys.exit(1)
