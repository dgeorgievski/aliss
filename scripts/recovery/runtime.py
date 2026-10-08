"""Local registered runtime. Never adopts, removes, resets, or globally cleans resources."""
import contextlib
import signal
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import time
import uuid
import shutil
from private import require, read, write, private_dir, safe_path, Refused
from process import run, ENV

ROOT = Path(__file__).resolve().parents[2]
SERVICES = {'postgres', 'orthanc', 'keycloak', 'api', 'portal'}
TABLES = ['cases', 'assignment_directory', 'demo_studies', 'demo_instances', 'study_uploads',
          'upload_uid_claims', 'audit_events', 'image_access_decisions', 'upload_events',
          'case_reports', 'case_report_heads', 'case_report_drafts', 'case_report_versions',
          'report_audit_events', 'reporting_migrations']
LABEL = 'com.docker.compose.'

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()

def sha(value):
    return hashlib.sha256(value).hexdigest()

def free_port(port):
    with socket.socket() as sock:
        try:
            sock.bind(('127.0.0.1', port))
        except OSError:
            raise Refused('port-unavailable') from None

def credentials(path):
    path = safe_path(path)
    require(path.is_file(), 'credentials-required')
    result = {}
    for line in path.read_text().splitlines():
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            result[k] = v.strip().strip('\"\'')
    return result

class Runtime:
    def __init__(self, control, project, env_file):
        self.control = private_dir(control)
        require(re.fullmatch(r'aliss33-(source|target)-[a-z0-9]{8}', project), 'project-refused')
        self.project = project
        self.env_file = safe_path(env_file)
        self.path = self.control / (project + '.json')
        self.model = self.control / (project + '.compose.json')
        self.registration = read(self.path) if self.path.exists() else None
        self.role = project.split('-')[1]
        self.port = 18090 if self.role == 'source' else 18091

    def docker(self, *args, **kwargs):
        return run(['docker', '--context', 'colima', *args], **kwargs)

    def objects(self, *args):
        return json.loads(self.docker(*args))

    def daemon(self):
        ctx = self.objects('context', 'inspect', 'colima')[0]
        require(ctx['Endpoints']['docker']['Host'] == 'unix://' + str(Path.home()/'.colima/default/docker.sock'), 'context-refused')
        return self.docker('info', '--format', '{{.ID}}').decode().strip()

    def compose(self, *args, **kwargs):
        return run(['docker-compose', '--env-file', str(self.env_file), '-p', self.project,
                    '-f', str(self.model), *args], **kwargs)

    def identity(self):
        return {'daemon': self.daemon(), 'repository': str(ROOT),
                'common': run(['git', '-C', str(ROOT), 'rev-parse', '--path-format=absolute', '--git-common-dir']).decode().strip()}

    def absent(self):
        require(self.registration is None or (self.registration['state']=='PREPARING' and not self.registration['containers']), 'already-registered')
        for listing, inspecting in [(('ps', '-aq'), ('inspect',)),
                                    (('volume', 'ls', '-q'), ('volume', 'inspect')),
                                    (('network', 'ls', '-q'), ('network', 'inspect'))]:
            ids = self.docker(*listing).decode().split()
            for obj in self.objects(*inspecting, *ids) if ids else []:
                labels = obj.get('Config', {}).get('Labels') or obj.get('Labels') or {}
                require(not obj.get('Name', '').lstrip('/').startswith(self.project)
                        and labels.get(LABEL+'project') != self.project, 'resource-exists')
        free_port(self.port)
        free_port(self.port + 2)

    def create_model(self, images=None):
        raw = run(['docker-compose', '--env-file', str(self.env_file), '-p', self.project,
                   '-f', str(ROOT/'deploy/local/compose.yml'), 'config', '--format', 'json'])
        model = json.loads(raw)
        # Keep interpolation placeholders on disk: rendered credentials never enter artifacts.
        template = json.loads(run(['docker-compose', '--env-file', str(self.env_file), '-p', self.project,
                    '-f', str(ROOT/'deploy/local/compose.yml'), 'config', '--no-interpolate', '--format', 'json']))
        for service in list(template['services']):
            if service not in SERVICES:
                del template['services'][service]
        for service, spec in template['services'].items():
            spec.pop('depends_on', None)
            spec['restart'] = 'no'
            spec['labels'] = {'org.aliss.recovery': self.project}
            if service in ('api', 'portal'):
                spec['image'] = images[service] if images else f'{self.project}-{service}'
                if images:
                    spec.pop('build', None)
            elif images:
                spec['image'] = images[service]
            if service == 'postgres':
                spec['volumes'] = [v for v in spec['volumes'] if v['type'] == 'volume']
            if service == 'portal':
                spec['ports'] = [{'target': 8080, 'published': str(self.port), 'host_ip': '127.0.0.1', 'protocol': 'tcp'}]
        template['volumes'] = {k: v for k, v in template['volumes'].items() if k != 'aliss-synthetic-seed'}
        require(set(template['services']) == SERVICES and set(template['networks']) == {'edge','aliss','imaging'}, 'model-services')
        write(self.model, template)
        # Resolve once to ensure generated model is valid; never persist the result.
        resolved = json.loads(self.compose('config', '--format', 'json'))
        for service, spec in resolved['services'].items():
            ports = spec.get('ports', [])
            require((service == 'portal' and len(ports) == 1 and ports[0]['host_ip'] == '127.0.0.1'
                     and str(ports[0]['published']) == str(self.port)) or (service != 'portal' and not ports), 'model-ports')
        return model

    def provision(self, images=None):
        self.absent()
        identity = self.identity()
        if self.registration:
            require(all(self.registration[k]==v for k,v in identity.items()), 'preparation-identity')
        self.create_model(images)
        self.registration = identity | {'project': self.project, 'state': 'PREPARING', 'containers': {},
                                        'model': sha(self.model.read_bytes()), 'port': self.port}
        write(self.path, self.registration)
        if images is None:
            self.compose('build', 'api', 'portal', timeout=900, limit=8*1024*1024)
        self.compose('create', '--no-build', timeout=180)
        ids = self.docker('ps', '-aq', '--filter', 'label='+LABEL+'project='+self.project).decode().split()
        objects = self.objects('inspect', *ids)
        require(len(objects) == 5, 'runtime-count')
        for obj in objects:
            service = obj['Config']['Labels'][LABEL+'service']
            require(service in SERVICES, 'runtime-service')
            self.registration['containers'][service] = {'id': obj['Id'], 'image': obj['Image'],
                                                       'config': self.fingerprint(obj)}
        self.register_resources()
        write(self.path, self.registration)
        self.verify()

    def register_resources(self):
        volumes = self.objects('volume','inspect',self.project+'_aliss-postgres',self.project+'_aliss-synthetic-archive')
        networks = self.objects('network','inspect',*[self.project+'_'+n for n in ('edge','aliss','imaging')])
        for obj in volumes + networks:
            require(obj.get('Labels',{}).get(LABEL+'project') == self.project, 'storage-owner')
            require(obj.get('Driver') in ('local','bridge'), 'storage-driver')
        self.registration['resources'] = {
            'volumes': {o['Name']: sha(canonical(o)) for o in volumes},
            'networks': {o['Name']: {'id':o['Id'],'internal':o['Internal'],'ipam':o['IPAM']} for o in networks}}

    def capacity(self):
        require(shutil.disk_usage(self.control).free >= 4*1024**3, 'host-capacity')
        data = self.exec('postgres','df','-Pk','/var/lib/postgresql/data').decode().splitlines()[-1].split()
        require(int(data[3])*1024 >= 4*1024**3, 'vm-capacity')
        return {'host_free':shutil.disk_usage(self.control).free,'vm_free':int(data[3])*1024}

    def helper(self, image, args, *, network='none', mount=None, **kwargs):
        self.verify()
        require(network in ('none', self.project+'_edge', self.project+'_imaging'), 'helper-network')
        name=self.project+'-helper-'+uuid.uuid4().hex
        cidfile=self.control/(name+'.cid')
        command=['run','--rm','-i','--name',name,'--cidfile',str(cidfile),
                 '--label','org.aliss.recovery.helper='+name,'--network',network,
                 '--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
                 '--memory','256m','--cpus','1','--pids-limit','32']
        if mount:
            volume,readonly=mount
            require(volume==self.project+'_aliss-synthetic-archive','helper-volume')
            command += ['--mount','type=volume,src='+volume+',dst=/archive'+(',readonly' if readonly else '')]
        if image==self.registration['containers']['postgres']['image']:
            command += ['--tmpfs','/var/lib/postgresql/data:rw,noexec,nosuid,size=1m']
        record={'name':name,'project':self.project,'image':self.objects('image','inspect',image)[0]['Id'],
                'network':network,'mount':mount,'finished':False}
        write(self.control/(name+'.helper.json'),record)
        try:
            return self.docker(*command,'--entrypoint',args[0],image,*args[1:],**kwargs)
        finally:
            self.cleanup_helpers()

    def cleanup_helpers(self):
        require(all(self.registration[k]==v for k,v in self.identity().items()),'helper-recovery-identity')
        for path in sorted(self.control.glob(self.project+'-helper-*.helper.json')):
            record=read(path)
            if record['finished']:continue
            name=record['name']
            require(re.fullmatch(re.escape(self.project)+r'-helper-[0-9a-f]{32}',name)
                    and record['project']==self.project,'helper-record')
            ids=self.docker('ps','-aq','--filter','name=^/'+name+'$').decode().split()
            if ids:
                require(len(ids)==1,'helper-recovery-identity')
                obj=self.objects('inspect',ids[0])[0]
                cidfile=safe_path(self.control/(name+'.cid'))
                require(obj['Config']['Labels'].get('org.aliss.recovery.helper')==name
                        and cidfile.read_text().strip()==obj['Id'] and obj['Image']==record['image'], 'helper-recovery-owner')
                require(not obj['HostConfig']['Privileged'] and obj['HostConfig']['ReadonlyRootfs']
                        and obj['HostConfig']['NetworkMode']==record['network'],'helper-recovery-config')
                expected_mounts=[] if not record['mount'] else [self.project+'_aliss-synthetic-archive']
                require(sorted(m['Name'] for m in obj['Mounts'] if m['Type']=='volume')==expected_mounts
                        and all(m['Type'] in ('volume','tmpfs') for m in obj['Mounts']), 'helper-recovery-mounts')
                self.docker('stop','--time','3',obj['Id'],timeout=15)
            record['finished']=True
            write(path,record)

    @staticmethod
    def fingerprint(obj):
        # Hash sensitive configuration privately; never serialize inspection/env values.
        host = dict(obj['HostConfig'])
        # Docker changes false to null on first start; both mean OOM killing enabled.
        host['OomKillDisable'] = bool(host.get('OomKillDisable'))
        return sha(canonical({'Config': obj['Config'], 'HostConfig': host, 'Mounts': obj['Mounts']}))

    def verify(self):
        require(self.registration is not None, 'registration-required')
        require(all(self.registration[k] == v for k, v in self.identity().items()), 'runtime-identity')
        require(sha(self.model.read_bytes()) == self.registration['model'], 'model-drift')
        ids = self.docker('ps', '-aq').decode().split()
        objects = self.objects('inspect', *ids) if ids else []
        owned = self.registration['containers']
        require(set(owned) == SERVICES, 'registration-incomplete')
        byid = {o['Id']: o for o in objects}
        volumes = set()
        networks = set()
        for service, record in owned.items():
            obj = byid.get(record['id'])
            require(obj is not None and obj['Image'] == record['image']
                    and self.fingerprint(obj) == record['config'], 'container-drift')
            require(obj['Config']['Labels'].get(LABEL+'project') == self.project
                    and obj['Config']['Labels'].get(LABEL+'service') == service, 'container-owner')
            require(not obj['HostConfig'].get('Privileged'), 'runtime-privilege')
            for mount in obj['Mounts']:
                if mount['Type'] == 'volume':
                    require(mount['Name'].startswith(self.project+'_'), 'volume-owner')
                    volumes.add(mount['Name'])
            networks.update(obj['NetworkSettings']['Networks'])
        for obj in objects:
            if obj['Id'] in {r['id'] for r in owned.values()}:
                continue
            require(not any(m.get('Name') in volumes for m in obj['Mounts'])
                    and not networks.intersection(obj['NetworkSettings']['Networks'])
                    and obj['Config'].get('Labels', {}).get(LABEL+'project') != self.project, 'foreign-attachment')
        require('resources' in self.registration, 'storage-registration-required')
        if 'resources' in self.registration:
            resources=self.registration['resources']
            for obj in self.objects('volume','inspect',*resources['volumes']):
                require(sha(canonical(obj))==resources['volumes'][obj['Name']], 'volume-drift')
            for obj in self.objects('network','inspect',*resources['networks']):
                expected=resources['networks'][obj['Name']]
                require({'id':obj['Id'],'internal':obj['Internal'],'ipam':obj['IPAM']}==expected, 'network-drift')
        return {s: byid[r['id']] for s, r in owned.items()}

    def mutate(self, action, service):
        current = self.verify()[service]
        require(action in ('start', 'stop'), 'action-refused')
        args = [action]
        if action == 'stop':
            args += ['--time', '170']
        self.docker(*args, current['Id'], timeout=190)
        state = self.verify()[service]['State']
        if action == 'stop':
            # API exit143 means termination, not confirmed ASP.NET request drain.
            allowed=(0,) if service=='api' else (0,143)
            require(not state['Running'] and not state['OOMKilled'] and state['ExitCode'] in allowed, 'unclean-stop')
        else:
            self.ready(service)

    def ready(self, service):
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            obj = self.objects('inspect', self.registration['containers'][service]['id'])[0]
            require(obj['State']['Running'], 'service-exited')
            health = obj['State'].get('Health')
            if health is None or health['Status'] == 'healthy':
                return
            time.sleep(1)
        raise Refused('readiness-timeout')

    def exec(self, service, *args, **kwargs):
        obj = self.verify()[service]
        return self.docker('exec', '-i', obj['Id'], *args, **kwargs)

    def sql(self, sql):
        return self.exec('postgres', 'psql', '-X', '-qAt', '-U', 'aliss_app', '-d', 'aliss',
                         '-v', 'ON_ERROR_STOP=1', data=sql.encode())

    def state(self, value):
        self.registration['state'] = value
        write(self.path, self.registration)

    def owned_ingress(self, service):
        """Closure may outlive broad runtime verification; never relax exact ownership.

        Model/storage/other-container drift must not prevent stopping an otherwise
        unchanged owned portal. A changed daemon, ID, label, image or config does.
        """
        require(service in ('portal','api'),'ingress-service')
        require(all(self.registration[k]==v for k,v in self.identity().items()),'quarantine-identity')
        record=self.registration['containers'][service]
        objects=self.objects('inspect',record['id'])
        require(len(objects)==1,'quarantine-inventory')
        obj=objects[0]
        require(obj['Id']==record['id'] and obj['Image']==record['image']
                and self.fingerprint(obj)==record['config'],'quarantine-drift')
        labels=obj['Config'].get('Labels') or {}
        require(labels.get(LABEL+'project')==self.project and labels.get(LABEL+'service')==service,
                'quarantine-owner')
        return obj

    def quarantine(self):
        """Attempt both exact-owned closures even when one check/stop fails."""
        closed=True
        for service in ('portal','api'):
            try:
                obj=self.owned_ingress(service)
                if obj['State']['Running']:
                    self.docker('stop','--time','170',obj['Id'],timeout=190)
                require(not self.owned_ingress(service)['State']['Running'],'quarantine-running')
            except BaseException:
                closed=False
        return closed

    @contextlib.contextmanager
    def ingress_guard(self):
        # Direct start_ingress callers and the larger CLI transaction share one
        # outer cleanup, including exceptions after READY and before CLI return.
        outer=not getattr(self,'_ingress_guard_active',False)
        self._ingress_guard_active=True
        try:
            yield
        except BaseException:
            if outer:
                # A second operator SIGTERM/INT cannot interrupt bounded cleanup.
                # SIGKILL/host loss remain explicit infrastructure limitations.
                handlers={sig:signal.getsignal(sig) for sig in (signal.SIGTERM,signal.SIGINT)}
                try:
                    for sig in handlers:signal.signal(sig,signal.SIG_IGN)
                    closed=self.quarantine()
                    persisted=True
                    try:self.state('FAILED')
                    except BaseException:persisted=False
                finally:
                    for sig,handler in handlers.items():signal.signal(sig,handler)
                if not closed:raise Refused('recovery-required-ingress-quarantine') from None
                if not persisted:raise Refused('recovery-required-failed-state') from None
            raise
        finally:
            if outer:self._ingress_guard_active=False

    def start_ingress(self):
        require(self.registration['state'] == 'RECONCILED', 'target-not-reconciled')
        with self.ingress_guard():
            self.state('ACTIVATING')
            self.mutate('start', 'api')
            self.mutate('start', 'portal')
            require(all(self.verify()[s]['State']['Running'] for s in ('api','portal')),'ingress-not-running')
            self.state('READY')
            # READY persistence is not the final fallible step of activation.
            require(all(self.verify()[s]['State']['Running'] for s in ('api','portal')),'ingress-not-running')
