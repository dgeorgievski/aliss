"""Focused recovery refusal tests; no Docker or protected-resource mutation."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'scripts/recovery'))
import private as p
from process import run

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.root.chmod(0o700)
    def tearDown(self):
        self.tmp.cleanup()
    def tar(self, members):
        path=self.root/'archive.tar'
        with tarfile.open(path,'w') as t:
            for name, kind in members:
                m=tarfile.TarInfo(name);m.type=kind
                if kind==tarfile.REGTYPE:
                    m.size=3;t.addfile(m,io.BytesIO(b'abc'))
                else:
                    m.linkname='outside' if kind in (tarfile.SYMTYPE,tarfile.LNKTYPE) else ''
                    t.addfile(m)
        path.chmod(0o600)
        return path
    def test_archive_refusals(self):
        cases=[ [('.. /x',tarfile.SYMTYPE)], [('../x',tarfile.REGTYPE)], [('/tmp/x',tarfile.REGTYPE)],
               [('x',tarfile.SYMTYPE)], [('x',tarfile.LNKTYPE)], [('x',tarfile.FIFOTYPE)],
               [('x',tarfile.REGTYPE),('x',tarfile.REGTYPE)], [('x',tarfile.REGTYPE),('x/y',tarfile.REGTYPE)],
               [('x/y',tarfile.REGTYPE),('x',tarfile.REGTYPE)], [('a/../x',tarfile.REGTYPE)],
               [('/' .join(['x']*18),tarfile.REGTYPE)]]
        sentinel=self.root/'sentinel';sentinel.write_text('unchanged')
        for case in cases:
            with self.subTest(case=case), self.assertRaises(p.Refused):p.archive_inventory(self.tar(case))
        self.assertEqual(sentinel.read_text(),'unchanged')
    def test_regular_archive(self):
        self.assertEqual(p.archive_inventory(self.tar([('x',tarfile.REGTYPE)]))['x']['bytes'],3)
    def test_json_refusals(self):
        for value in [b'{"x":1,"x":2}',b'{"x":NaN}',b'['*22+b'0'+b']'*22,b'{broken']:
            with self.subTest(value=value),self.assertRaises(p.Refused):p.decode(value)
    def test_permissions_and_links(self):
        file=self.root/'data';file.write_text('secret')
        with self.assertRaises(p.Refused):p.digest(file)
        file.chmod(0o600)
        link=self.root/'link';link.symlink_to(file)
        with self.assertRaises(p.Refused):p.digest(link)
        os.link(file,self.root/'hard')
        with self.assertRaises(p.Refused):p.digest(file)
    def test_lock_excludes_concurrent_operation(self):
        with p.lock(self.root,'source'):
            with self.assertRaises(p.Refused):
                with p.lock(self.root,'source'):pass
    def test_subprocess_bounded_private_errors(self):
        for code,kwargs in [('import time;time.sleep(2)',{'timeout':0.1}),
                            ('print("SECRET-CANARY"*1000)',{'limit':100}),
                            ('import sys;sys.stderr.write("SECRET-CANARY");sys.exit(1)',{})]:
            with self.assertRaises(p.Refused) as ctx:run([sys.executable,'-c',code],**kwargs)
            self.assertNotIn('SECRET',str(ctx.exception))
    def bundle(self):
        b=self.root/'bundle';b.mkdir(mode=0o700)
        for name in p.COMPONENTS:p.write(b/name,b'{}')
        archive=self.tar([('x',tarfile.REGTYPE)])
        p.write(b/'orthanc.tar',archive.read_bytes())
        m={'format':1,'operation':'test','created':'2026-10-08T00:00:00+00:00','compatibility':{'commit':'known'},'components':{n:p.digest(b/n) for n in p.COMPONENTS}}
        p.write(b/'manifest.json',m)
        fingerprint=p.digest(b/'manifest.json')['sha256']
        p.write(b/'COMPLETE',fingerprint.encode())
        return b,fingerprint
    def test_bundle_trusted_lineage_and_integrity(self):
        b,fingerprint=self.bundle()
        p.validate_bundle(b,{'commit':'known'},{'test':fingerprint})
        with self.assertRaises(p.Refused):p.validate_bundle(b,{'commit':'known'}, {})
        with self.assertRaises(p.Refused):p.validate_bundle(b,{'commit':'other'}, {'test':fingerprint})
        p.write(b/'postgres.dump',b'corrupt')
        with self.assertRaises(p.Refused):p.validate_bundle(b,{'commit':'known'}, {'test':fingerprint})
    def test_partial_and_extra_inventory(self):
        b,fingerprint=self.bundle()
        (b/'COMPLETE').unlink()
        with self.assertRaises(p.Refused):p.validate_bundle(b,{'commit':'known'}, {'test':fingerprint})


# These tests drive the same lifecycle functions as the live operator command.
import importlib.util
from unittest.mock import patch
import contextlib
spec=importlib.util.spec_from_file_location('recovery_command',Path(__file__).resolve().parents[2]/'scripts/recover-local.py')
command=importlib.util.module_from_spec(spec);spec.loader.exec_module(command)
from runtime import Runtime, SERVICES

class LifecycleTests(unittest.TestCase):
    setUp=RecoveryTests.setUp
    tearDown=RecoveryTests.tearDown
    tar=RecoveryTests.tar
    bundle=RecoveryTests.bundle
    def test_staged_copy_rejects_changed_component(self):
        b,fingerprint=self.bundle()
        stage=p.stage_bundle(b,self.root/'stage',{'commit':'known'},{'test':fingerprint})
        p.write(b/'postgres.dump',b'changed-after-copy')
        p.validate_bundle(stage,{'commit':'known'},{'test':fingerprint})
        with self.assertRaises(p.Refused):p.stage_bundle(b,self.root/'second',{'commit':'known'},{'test':fingerprint})

    def test_unsafe_project_refused_before_docker(self):
        for name in ['john-demo','local','aliss31-rehearsal-20261001','aliss33-source-../escape','aliss33-source-7d82a901;id']:
            with self.subTest(name=name),patch.object(Runtime,'docker') as docker,self.assertRaises(p.Refused):
                Runtime(self.root,name,self.root/'env')
            docker.assert_not_called()

    def fake(self):
        class Fake:
            project='aliss33-source-12345678';role='source'
            def __init__(self,root):
                self.control=root;self.registration={'state':'READY'};self.calls=[]
                self.objects={s:{'Id':s+'-original','State':{'Running':True}} for s in SERVICES}
            def verify(self):return self.objects
            def capacity(self):return {}
            def sql(self,_):return b'0'
            def mutate(self,action,service):
                self.calls.append((action,service))
                self.objects[service]['State']['Running']=action=='start'
            def exec(self,*args,**kwargs):kwargs['output'].write(b'trusted-dump')
        return Fake(self.root)

    def test_recovery_never_starts_initially_stopped_or_replaced(self):
        runtime=self.fake();runtime.objects['portal']['State']['Running']=False
        journal=self.root/'journal.json'
        record={'project':runtime.project,'ids':{s:o['Id'] for s,o in runtime.objects.items()},
                'running':{s:o['State']['Running'] for s,o in runtime.objects.items()}}
        p.write(journal,record);runtime.objects['api']['State']['Running']=False
        command.recover(runtime,journal)
        self.assertEqual(runtime.calls,[('start','api')])
        runtime.calls.clear();runtime.objects['api']['Id']='replacement'
        with self.assertRaises(p.Refused):command.recover(runtime,journal)
        self.assertFalse(runtime.calls)

    def test_interrupted_capture_recovers_without_complete(self):
        runtime=self.fake();original=runtime.mutate
        def interrupt(action,service):
            if action=='stop' and service=='api':raise KeyboardInterrupt()
            original(action,service)
        runtime.mutate=interrupt
        with patch.object(command,'identity',return_value={}),patch.object(command,'compatibility',return_value={}):
            with self.assertRaises(KeyboardInterrupt):command.backup(runtime)
        self.assertTrue(all(o['State']['Running'] for o in runtime.objects.values()))
        self.assertFalse(list(self.root.glob('*/COMPLETE')))
        journal=p.read(next(self.root.glob('*.journal.json')))
        self.assertEqual(journal['capture'],'FAILED');self.assertTrue(journal['recovered'])

    def test_capture_success_recovery_failure_never_publishes(self):
        runtime=self.fake();original=runtime.mutate
        def fail_restart(action,service):
            if action=='start':raise p.Refused('synthetic-restart-failure')
            original(action,service)
        runtime.mutate=fail_restart
        archive=self.tar([('file',tarfile.REGTYPE)])
        def cold(runtime,path):p.write(path,archive.read_bytes())
        @contextlib.contextmanager
        def held(runtime):yield lambda:None
        with patch.object(command,'identity',return_value={}),patch.object(command,'database',return_value={}),patch.object(command,'archive',return_value={}),patch.object(command,'frozen',held),patch.object(command,'cold_archive',cold),patch.object(command,'compatibility',return_value={}):
            with self.assertRaises(p.Refused):command.backup(runtime)
        self.assertFalse(list(self.root.glob('*/COMPLETE')))
        self.assertFalse(p.read(next(self.root.glob('*.journal.json')))['recovered'])

    def test_failed_target_cannot_start_ingress(self):
        runtime=Runtime(self.root,'aliss33-target-12345678',self.root/'env')
        for state in ['PREPARING','FAILED','LOADING']:
            runtime.registration={'state':state}
            with patch.object(runtime,'mutate') as mutate,self.assertRaises(p.Refused):runtime.start_ingress()
            mutate.assert_not_called()


class IdentityContractTests(unittest.TestCase):
    def probe(self, change=None, policy_change=None):
        import base64, copy, urllib.parse
        recipe=json.loads((Path(__file__).resolve().parents[2]/'deploy/local/keycloak/realm-aliss.json').read_text())
        policy=json.loads((Path(__file__).resolve().parents[2]/'scripts/recovery/identity-policy.json').read_text())
        actual_policy=copy.deepcopy(policy)
        if policy_change:policy_change(actual_policy)
        users=copy.deepcopy(recipe['users']);clients=copy.deepcopy(recipe['clients'])
        for c in clients:
            c['id']=c['clientId']
            # Explicit fixture of the pinned server's imported representation;
            # kept independent of the production validator's defaults.
            for k,v in {
                'standardFlowEnabled':True,'implicitFlowEnabled':False,
                'serviceAccountsEnabled':False,'fullScopeAllowed':True,
                'consentRequired':False,'bearerOnly':False,
                'authenticationFlowBindingOverrides':{},'frontchannelLogout':False,
                'clientAuthenticatorType':'client-secret','surrogateAuthRequired':False,
                'notBefore':0,'webOrigins':['http://localhost'],
                'defaultClientScopes':['web-origins','acr','profile','roles','basic','email'],
                'optionalClientScopes':['address','phone','offline_access','organization','microprofile-jwt'],
                'attributes':{'post.logout.redirect.uris':'+'},
            }.items():c.setdefault(k,v)
            c['attributes']['realm_client']='false'
            if c['clientId']=='aliss-portal-bff':
                for m in c['protocolMappers']:
                    if m['name']=='audience':m['config']['userinfo.token.claim']='true'
        if change:change(users,clients)
        class Response:
            def __init__(self,value):self.data=json.dumps(value).encode()
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,_):return self.data
        def urlopen(req,timeout):
            path=urllib.parse.urlparse(req.full_url).path
            if path=='/realms/master/protocol/openid-connect/token':return Response({'access_token':'synthetic-admin-token'})
            if path=='/realms/aliss/protocol/openid-connect/token':
                user=next(u for u in users if u['username']==urllib.parse.parse_qs(req.data.decode())['username'][0])
                payload={'sub':user['id'],'clinic':user['attributes']['clinic'][0],'role':user['realmRoles'][0]}
                encoded=base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
                return Response({'access_token':'synthetic.'+encoded+'.synthetic'})
            if path=='/admin/realms/aliss':return Response(actual_policy['realm'])
            suffix=urllib.parse.unquote(path.removeprefix('/admin/realms/aliss/'))
            if suffix=='authentication/flows':return Response([f for f in actual_policy['flows'].values() if f['topLevel']])
            if suffix=='authentication/required-actions':return Response(actual_policy['requiredActions'])
            if suffix.startswith('authentication/config/'):
                return Response(actual_policy['configs'][suffix.removeprefix('authentication/config/')])
            if suffix.startswith('authentication/flows/'):
                alias=suffix.removeprefix('authentication/flows/')
                if alias.endswith('/executions'):
                    def executions(name):
                        output=[]
                        for e in actual_policy['flows'][name]['authenticationExecutions']:
                            item={}
                            if e.get('authenticatorConfig'):item['authenticationConfig']=e['authenticatorConfig']
                            if e.get('flowAlias'):
                                item['flowId']=e['flowAlias'];output.extend(executions(e['flowAlias']))
                            output.append(item)
                        return output
                    return Response(executions(alias.removesuffix('/executions')))
                return Response(actual_policy['flows'][alias])
            if suffix=='users':return Response(users)
            if suffix=='identity-provider/instances':return Response([])
            if suffix=='clients':return Response(clients+[{'clientId':n} for n in ['account','account-console','admin-cli','broker','realm-management','security-admin-console']])
            if suffix.startswith('clients/'):return Response(next(c for c in clients if c['id']==suffix.split('/')[1]))
            if suffix.startswith('users/'):
                uid=suffix.split('/')[1];user=next(u for u in users if u['id']==uid)
                if suffix.endswith('/federated-identity'):return Response([])
                if suffix.endswith('/role-mappings/realm/composite'):return Response([{'name':r} for r in user['realmRoles']])
                return Response(user)
            raise AssertionError('unexpected fixed endpoint')
        payload={'recipe':recipe,'admin':'fixture','password':'SECRET-CANARY','demo':'SECRET-CANARY','seed':False,'policy':policy}
        output=io.StringIO()
        with patch('sys.stdin',io.StringIO(json.dumps(payload))),patch('sys.stdout',output),patch('urllib.request.urlopen',urlopen):
            exec((Path(__file__).resolve().parents[2]/'scripts/recovery/identity_probe.py').read_text(),{})
        self.assertNotIn('SECRET-CANARY',output.getvalue())
        return json.loads(output.getvalue())
    def test_seed_contract_and_import_defaults(self):self.assertEqual(len(self.probe()['users']),9)
    def test_authorization_drift_refused(self):
        changes=[lambda u,c:u[0].update(enabled=False),lambda u,c:u[0].update(id='wrong-subject'),
                 lambda u,c:u[0]['attributes'].update(clinic=['wrong-clinic']),
                 lambda u,c:u[0].update(realmRoles=['administrator']),
                 lambda u,c:c[0]['redirectUris'].append('http://other.invalid'),
                 lambda u,c:c[0]['attributes'].update({'pkce.code.challenge.method':'plain'}),
                 lambda u,c:c[0]['protocolMappers'][0]['config'].update({'claim.name':'other'}),
                 lambda u,c:u.append(dict(u[0],id='extra-user'))]
        for number,change in enumerate(changes):
            with self.subTest(number=number):self.assertIn('error',self.probe(change))

    def test_client_policy_drift_refused_by_real_probe(self):
        changes={
            'consentRequired':True,'bearerOnly':True,
            'authenticationFlowBindingOverrides':{'browser':'synthetic-custom-flow'},
            'frontchannelLogout':None,'clientAuthenticatorType':'client-jwt',
            'surrogateAuthRequired':True,'notBefore':1,
            'standardFlowEnabled':False,'implicitFlowEnabled':True,
            'serviceAccountsEnabled':True,'fullScopeAllowed':False,
            'authorizationServicesEnabled':True,'authorizationSettings':{'policyEnforcementMode':'PERMISSIVE'},
            'defaultClientScopes':['profile'],'optionalClientScopes':[],
            'webOrigins':['*'],'attributes':{'custom.policy':'true'},
            'rootUrl':'https://other.invalid','baseUrl':'https://other.invalid',
            'adminUrl':'https://other.invalid','registeredNodes':{'other.invalid':1},
            'unknownFuturePolicy':True,
        }
        for client in ['aliss-portal-bff','aliss-case-api']:
            for field,value in changes.items():
                def change(users,clients):
                    c=next(c for c in clients if c['clientId']==client)
                    c[field]=not c[field] if field=='frontchannelLogout' else value
                with self.subTest(client=client,field=field):
                    self.assertIn('error',self.probe(change))

    def test_client_contract_records_defaults_and_refuses_missing_fields(self):
        baseline=self.probe()
        for client in baseline['clients']:
            self.assertIs(client['consentRequired'],False)
            self.assertIs(client['bearerOnly'],False)
            self.assertEqual(client['authenticationFlowBindingOverrides'],{})
            self.assertEqual(client['clientAuthenticatorType'],'client-secret')
        for field in ['consentRequired','bearerOnly','authenticationFlowBindingOverrides','attributes','webOrigins']:
            for client in ['aliss-portal-bff','aliss-case-api']:
                with self.subTest(client=client,missing=field):
                    self.assertIn('error',self.probe(lambda u,cs:next(c for c in cs if c['clientId']==client).pop(field)))
        def equivalent(users,clients):
            for c in clients:
                c['defaultClientScopes'].reverse()
                c['optionalClientScopes'].reverse()
                c['attributes']['client.secret.creation.time']='synthetic-timestamp'
                c['authorizationServicesEnabled']=False
                c['authenticationFlowBindingOverrides']={}
        self.assertEqual(self.probe(equivalent),baseline)


    def test_realm_policy_and_flow_drift_refused(self):
        changes=[
            lambda p:p['realm'].update(browserFlow='custom-browser'),
            lambda p:p['realm'].update(resetPasswordAllowed=True),
            lambda p:p['realm'].update(verifyEmail=True),
            lambda p:p['realm'].update(sslRequired='none'),
            lambda p:p['realm'].update(rememberMe=True),
            lambda p:p['realm'].update(passwordPolicy='length(1)'),
            lambda p:p['realm'].update(organizationsEnabled=True),
            lambda p:p['realm'].update(otpPolicyDigits=4),
            lambda p:p['flows']['forms']['authenticationExecutions'][0].update(requirement='DISABLED'),
            lambda p:p['flows']['forms']['authenticationExecutions'][0].update(authenticator='custom-password'),
            lambda p:p['flows']['browser']['authenticationExecutions'][0].update(priority=999),
            lambda p:p['flows']['browser']['authenticationExecutions'].pop(),
            lambda p:p['flows']['direct grant']['authenticationExecutions'][1].update(requirement='ALTERNATIVE'),
            lambda p:p['flows']['reset credentials']['authenticationExecutions'][1].update(requirement='DISABLED'),
            lambda p:p['flows']['clients']['authenticationExecutions'][0].update(requirement='DISABLED'),
            lambda p:p['flows']['Browser - Conditional 2FA'].update(providerId='custom-flow'),
            lambda p:p['flows']['forms']['authenticationExecutions'][0].update(userSetupAllowed=True),
            lambda p:p['configs']['browser-conditional-credential']['config'].update(credentials='password'),
            lambda p:p['requiredActions'][0].update(defaultAction=True),
            lambda p:p['requiredActions'][0].update(enabled=not p['requiredActions'][0]['enabled']),
        ]
        for number,change in enumerate(changes):
            with self.subTest(number=number):self.assertIn('error',self.probe(policy_change=change))

    def test_realm_policy_recorded_and_metadata_equivalent(self):
        baseline=self.probe();policy=baseline['authentication']
        self.assertEqual(policy['realm']['browserFlow'],'browser')
        self.assertIs(policy['realm']['resetPasswordAllowed'],False)
        self.assertIs(policy['realm']['verifyEmail'],False)
        self.assertEqual(policy['flows']['forms']['authenticationExecutions'][0]['authenticator'],'auth-username-password-form')
        self.assertEqual(policy['flows']['forms']['authenticationExecutions'][0]['requirement'],'REQUIRED')
        def metadata(p):
            p['realm']['passwordPolicy']=''
            for f in p['flows'].values():f.update(id='generated-id',description='Display text')
            for c in p['configs'].values():c['id']='generated-config'
            for a in p['requiredActions']:a['name']='Display text'
            p['requiredActions'].reverse()
        self.assertEqual(self.probe(policy_change=metadata),baseline)


class OwnershipTests(unittest.TestCase):
    setUp=RecoveryTests.setUp
    tearDown=RecoveryTests.tearDown
    def test_reinspection_refuses_drift_before_mutation(self):
        import copy
        runtime=Runtime(self.root,'aliss33-source-12345678',self.root/'env')
        p.write(runtime.model,{})
        originals=[]
        for service in SERVICES:
            originals.append({'Id':service,'Image':'fixed-image','Name':'/'+runtime.project+'-'+service,
                              'Config':{'Labels':{'com.docker.compose.project':runtime.project,'com.docker.compose.service':service}},
                              'HostConfig':{'Privileged':False},'Mounts':[],
                              'NetworkSettings':{'Networks':{runtime.project+'_edge':{}}},'State':{'Running':True}})
        runtime.registration={'daemon':'fixed-daemon','model':__import__('runtime').sha(runtime.model.read_bytes()),
                              'containers':{o['Config']['Labels']['com.docker.compose.service']:{'id':o['Id'],'image':o['Image'],'config':runtime.fingerprint(o)} for o in originals},
                              'resources':{'volumes':{},'networks':{}}}
        changes=[lambda os:os.pop(),lambda os:os[0].update(Image='changed-image'),
                 lambda os:os[0]['Config']['Labels'].update({'com.docker.compose.project':'john-demo'}),
                 lambda os:os[0]['HostConfig'].update(Privileged=True),
                 lambda os:os.append({'Id':'foreign','Config':{'Labels':{}},'Mounts':[],'NetworkSettings':{'Networks':{runtime.project+'_edge':{}}}})]
        for number,change in enumerate(changes):
            objects=copy.deepcopy(originals);change(objects)
            def inspect(*args):return objects if args[0]=='inspect' else []
            with self.subTest(number=number),patch.object(runtime,'identity',return_value={'daemon':'fixed-daemon'}),patch.object(runtime,'objects',side_effect=inspect),patch.object(runtime,'docker',return_value=b'ids') as docker:
                with self.assertRaises(p.Refused):runtime.mutate('stop','api')
                self.assertFalse(any(c.args[0] in ('stop','start','run') for c in docker.call_args_list))
        with patch.object(runtime,'identity',return_value={'daemon':'different-daemon'}),patch.object(runtime,'docker') as docker:
            with self.assertRaises(p.Refused):runtime.mutate('stop','api')
            docker.assert_not_called()

if __name__=='__main__':unittest.main()
