"""Production CLI/activation/stop paths with controlled Docker transport.

No live resources; private fixture bundles and real registration writes. SIGTERM
cases signal only this test process with the production CLI's installed handler.
"""
import contextlib
import copy
import io
import os
from pathlib import Path
import signal
import sys
import unittest
from unittest.mock import patch
import test_recovery as fixtures
command=fixtures.command
p=fixtures.p
from runtime import Runtime, SERVICES, LABEL


class TransportRuntime(Runtime):
    def __init__(self, root, project, failure='', running=False):
        super().__init__(root, project, root/'env')
        self.failure=failure;self.fired=False;self.calls=[];self.state_writes=[]
        self.transport={s:{'Id':s+'-owned','Image':'fixed-image',
            'Config':{'Labels':{LABEL+'project':project,LABEL+'service':s}},
            'HostConfig':{},'Mounts':[],
            'State':{'Running':running,'OOMKilled':False,'ExitCode':0}} for s in SERVICES}
        self.registration=self.identity()|{'state':'READY' if running else 'PREPARING',
            'containers':{s:{'id':o['Id'],'image':o['Image'],'config':self.fingerprint(o)} for s,o in self.transport.items()}}
        p.write(self.path,self.registration)
    def identity(self):return {'daemon':'fixture-daemon','repository':'fixture-repo','common':'fixture-common'}
    def verify(self):
        if self.transport['portal']['State']['Running'] and 'start-portal' in self.calls and not self.fired:
            if self.failure in ('poststart-verify','postready-verify') and (self.failure=='poststart-verify' or self.registration['state']=='READY'):
                self.fired=True;raise p.Refused('injected-verification')
        return copy.deepcopy(self.transport)
    def objects(self, *args):
        assert args[0]=='inspect'
        objects=[copy.deepcopy(o) for o in self.transport.values() if o['Id'] in args[1:]]
        return objects
    def docker(self, action, *args, **kwargs):
        obj=next(o for o in self.transport.values() if o['Id']==args[-1])
        service=obj['Config']['Labels'][LABEL+'service']
        self.calls.append(action+'-'+service)
        if action=='stop' and service=='portal' and self.failure=='initial-close' and not self.fired:
            self.fired=True;raise p.Refused('injected-initial-close')
        if action=='stop' and self.failure=='cleanup-signal' and self.fired:os.kill(os.getpid(),signal.SIGTERM)
        if action=='stop' and service=='portal' and self.failure=='stop-failure':
            raise p.Refused('injected-stop-failure')
        obj['State']['Running']=action=='start'
        if action=='start' and service=='portal' and not self.fired:
            if self.failure=='owner-drift':
                self.fired=True;obj['Config']['Labels'][LABEL+'project']='unrelated'
                raise p.Refused('injected-owner-drift')
            if self.failure=='signal':
                self.fired=True;os.kill(os.getpid(),signal.SIGTERM)
            if self.failure in ('poststart-transport','stop-failure','cleanup-signal'):
                self.fired=True;raise p.Refused('injected-poststart-transport')
        return b''
    def ready(self, service):
        if service=='portal' and self.failure=='readiness' and not self.fired:
            self.fired=True;raise p.Refused('injected-readiness')
        return super().ready(service)
    def absent(self):pass
    def capacity(self):return {}
    def provision(self, images):pass
    def sql(self, sql):return b'0'
    def exec(self, *args, **kwargs):pass


class IngressTransactionTests(unittest.TestCase):
    setUp=fixtures.RecoveryTests.setUp
    tearDown=fixtures.RecoveryTests.tearDown
    tar=fixtures.RecoveryTests.tar
    bundle=fixtures.RecoveryTests.bundle

    def exercise(self, action, failure):
        b,_=self.bundle();compat={'commit':'fixture','images':{}}
        expected={'archive':p.archive_inventory(b/'orthanc.tar'),'logical_archive':{}}
        p.write(b/'integrity.json',expected)
        manifest=p.read(b/'manifest.json');manifest['compatibility']=compat
        manifest['components']={n:p.digest(b/n) for n in p.COMPONENTS}
        p.write(b/'manifest.json',manifest);fingerprint=p.digest(b/'manifest.json')['sha256']
        p.write(b/'COMPLETE',fingerprint.encode());p.write(self.root/'trusted.json',{'test':fingerprint})
        p.write(self.root/'aliss33-source-12345678.json',{})
        target=TransportRuntime(self.root,'aliss33-target-12345678',failure,running=action=='start')
        source=TransportRuntime(self.root,'aliss33-source-12345678')
        def cold(runtime,path,load=False):
            if not load:p.write(path,(b/'orthanc.tar').read_bytes())
        original_write=p.write
        def write(path,value):
            if path==target.path:
                target.state_writes.append(value['state'])
                if value['state']=='READY' and failure in ('ready-write','ready-and-failed-write'):
                    raise OSError('synthetic-private-error')
                if value['state']=='READY' and failure in ('ready-postwrite','failed-write'):
                    original_write(path,value);raise OSError('synthetic-private-error')
                if value['state']=='FAILED' and failure in ('failed-write','ready-and-failed-write'):
                    raise OSError('synthetic-private-error')
            return original_write(path,value)
        argv=['recovery','restore' if action=='restore' else 'start','--control',str(self.root),
              '--project',target.project,'--env-file',str(self.root/'env')]
        if action=='restore':argv+=['--bundle',str(b)]
        handler=signal.getsignal(signal.SIGTERM)
        mask=os.umask(0o077)
        try:
            with patch.object(sys,'argv',argv),patch.object(command,'Runtime',lambda c,n,e:source if '-source-' in n else target),patch.object(command,'compatibility',return_value=compat),patch.object(command,'identity',return_value={}),patch.object(command,'archive',return_value={}),patch.object(command,'database',return_value={}),patch.object(command,'cold_archive',cold),patch('runtime.write',side_effect=write),contextlib.redirect_stdout(io.StringIO()):
                if failure:
                    with self.assertRaises((p.Refused,OSError,KeyboardInterrupt)) as error:command.main()
                    if failure in ('owner-drift','stop-failure'):
                        self.assertEqual(str(error.exception),'recovery-required-ingress-quarantine')
                    if failure in ('failed-write','ready-and-failed-write'):
                        self.assertEqual(str(error.exception),'recovery-required-failed-state')
                else:command.main()
        finally:
            signal.signal(signal.SIGTERM,handler);os.umask(mask)
        return target

    def test_restore_and_restart_late_failures_quarantine(self):
        # Each case gets an independent private bundle/registration/staging root.
        for action in ('restore','start'):
            for failure in ('poststart-transport','readiness','poststart-verify','postready-verify',
                            'ready-write','ready-postwrite','failed-write','ready-and-failed-write','signal','cleanup-signal'):
                with self.subTest(action=action,failure=failure):
                    self.tearDown();self.setUp();r=self.exercise(action,failure)
                    self.assertIn('start-portal',r.calls)
                    self.assertEqual(r.calls[-2:],['stop-portal','stop-api'])
                    self.assertTrue(all(not r.transport[s]['State']['Running'] for s in ('portal','api')))
                    self.assertIn('FAILED',r.state_writes)
                    if failure not in ('failed-write','ready-and-failed-write'):
                        self.assertEqual(p.read(r.path)['state'],'FAILED')

    def test_restart_initial_closure_failure_is_also_quarantined(self):
        r=self.exercise('start','initial-close')
        self.assertNotIn('start-api',r.calls)
        self.assertEqual(r.calls[-2:],['stop-portal','stop-api'])
        self.assertFalse(r.transport['portal']['State']['Running'])
        self.assertFalse(r.transport['api']['State']['Running'])
        self.assertEqual(p.read(r.path)['state'],'FAILED')

    def test_quarantine_failure_still_attempts_other_owned_service(self):
        for failure in ('owner-drift','stop-failure'):
            with self.subTest(failure=failure):
                self.tearDown();self.setUp();r=self.exercise('restore',failure)
                self.assertFalse(r.transport['api']['State']['Running'])
                self.assertTrue(r.transport['portal']['State']['Running'])
                if failure=='owner-drift':self.assertNotIn('stop-portal',r.calls)
                self.assertEqual(p.read(r.path)['state'],'FAILED')

    def test_activation_success_commits_ready_after_checks(self):
        for action in ('restore','start'):
            with self.subTest(action=action):
                self.tearDown();self.setUp();r=self.exercise(action,'')
                self.assertTrue(all(r.transport[s]['State']['Running'] for s in ('portal','api')))
                self.assertEqual(p.read(r.path)['state'],'READY')
                self.assertIn('ACTIVATING',r.state_writes)
                self.assertNotIn('FAILED',r.state_writes)

    def test_quarantine_refuses_changed_identity_and_container(self):
        for field in ('daemon','id','image','config','owner'):
            with self.subTest(field=field):
                r=TransportRuntime(self.root,'aliss33-target-12345678',running=True)
                if field=='daemon':r.registration['daemon']='other-daemon'
                elif field=='id':r.transport['portal']['Id']='replacement-id'
                elif field=='image':r.transport['portal']['Image']='other-image'
                elif field=='config':r.transport['portal']['HostConfig']['Privileged']=True
                else:r.transport['portal']['Config']['Labels'][LABEL+'project']='unrelated'
                self.assertFalse(r.quarantine())
                self.assertNotIn('stop-portal',r.calls)
                if field=='daemon':self.assertEqual(r.calls,[])


class DrainTests(unittest.TestCase):
    setUp=fixtures.RecoveryTests.setUp
    tearDown=fixtures.RecoveryTests.tearDown
    tar=fixtures.RecoveryTests.tar

    def test_production_stop_requires_confirmed_graceful_api_exit(self):
        for status in ({'Running':False,'OOMKilled':False,'ExitCode':137},
                       {'Running':False,'OOMKilled':False,'ExitCode':143},
                       {'Running':False,'OOMKilled':True,'ExitCode':0},
                       {'Running':True,'OOMKilled':False,'ExitCode':0},
                       {'Running':False,'OOMKilled':False}):
            r=TransportRuntime(self.root,'aliss33-source-12345678',running=True)
            def stop(*args,**kwargs):r.transport['api']['State']=status
            with self.subTest(status=status),patch.object(r,'docker',side_effect=stop):
                with self.assertRaises((p.Refused,KeyError)):r.mutate('stop','api')
        r=TransportRuntime(self.root,'aliss33-source-12345678',running=True)
        r.mutate('stop','api')
        self.assertFalse(r.transport['api']['State']['Running'])

    def test_capture_refuses_uncertain_stop_and_nonterminal_or_active_writer(self):
        for failure in ('forced-stop','uncertain-stop','receiving','processing','active-db-writer'):
            with self.subTest(failure=failure):
                self.tearDown();self.setUp();r=fixtures.LifecycleTests.fake(self)
                original=r.mutate
                def mutate(action,service):
                    original(action,service)
                    if (action,service)==('stop','api') and failure in ('forced-stop','uncertain-stop'):
                        raise p.Refused('unclean-stop' if failure=='forced-stop' else 'process-timeout')
                r.mutate=mutate
                r.sql=lambda sql: b'1' if (('study_uploads' in sql and failure in ('receiving','processing')) or ('pg_stat_activity' in sql and failure=='active-db-writer')) else b'0'
                @contextlib.contextmanager
                def held(runtime):yield lambda:None
                with patch.object(command,'identity',return_value={}),patch.object(command,'compatibility',return_value={}),patch.object(command,'frozen',held),patch.object(command,'database') as database,patch.object(command,'archive') as archive:
                    with self.assertRaises(p.Refused):command.backup(r)
                    database.assert_not_called();archive.assert_not_called()
                self.assertFalse(list(self.root.glob('*/COMPLETE')))
                journal=p.read(next(self.root.glob('*.journal.json')))
                self.assertEqual(journal['capture'],'FAILED');self.assertTrue(journal['recovered'])
                self.assertTrue(all(o['State']['Running'] for o in r.objects.values()))

    def test_capture_waits_for_stop_then_snapshots_terminal_state(self):
        r=fixtures.LifecycleTests.fake(self);events=[];original=r.mutate
        state={'request':'processing'}
        def mutate(action,service):
            original(action,service)
            if (action,service)==('stop','api'):
                events.append('request-settled');state['request']='failed'
        r.mutate=mutate
        r.sql=lambda sql:b'0' if state['request']=='failed' else b'1'
        @contextlib.contextmanager
        def held(runtime):events.append('locked');yield lambda:None
        def database(*args):
            self.assertEqual(state['request'],'failed');events.append('snapshot');return {'terminal':'failed'}
        archive=self.tar([('file',__import__('tarfile').REGTYPE)])
        with patch.object(command,'identity',return_value={}),patch.object(command,'compatibility',return_value={}),patch.object(command,'frozen',held),patch.object(command,'database',side_effect=database),patch.object(command,'archive',return_value={}),patch.object(command,'cold_archive',side_effect=lambda runtime,path:p.write(path,archive.read_bytes())),contextlib.redirect_stdout(io.StringIO()):
            mask=os.umask(0o077)
            try:command.backup(r)
            finally:os.umask(mask)
        self.assertEqual(events,['request-settled','locked','snapshot'])
        self.assertEqual(len(list(self.root.glob('*/COMPLETE'))),1)


if __name__=='__main__':unittest.main()
