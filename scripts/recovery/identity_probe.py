"""Runs in an isolated helper on the registered edge network; stdin is private."""
import json
import base64
import sys
import urllib.request
import urllib.parse

values=json.load(sys.stdin)
origin='http://keycloak:8080'
def request(path, data=None, method=None, token=None):
    headers={}
    if token:headers['Authorization']='Bearer '+token
    if isinstance(data,dict):
        data=json.dumps(data).encode();headers['Content-Type']='application/json'
    req=urllib.request.Request(origin+path,data=data,headers=headers,method=method)
    with urllib.request.urlopen(req,timeout=20) as r:
        b=r.read(8*1024*1024+1)
        if len(b)>8*1024*1024:raise ValueError('limit')
        return json.loads(b) if b else None
stage='admin-login'
try:
    form=urllib.parse.urlencode({'client_id':'admin-cli','grant_type':'password','username':values['admin'], 'password':values['password']}).encode()
    token=request('/realms/master/protocol/openid-connect/token',form)['access_token']
    def get(path):return request('/admin/realms/aliss/'+path,token=token)
    expected=values['recipe']
    stage='users'
    users=get('users?max=100')
    assert len(users)==len(expected['users'])
    result=[]
    app_roles={r['name'] for r in expected['roles']['realm']}
    for seed in expected['users']:
        user=next(u for u in users if u['id']==seed['id'])
        user=get('users/'+user['id'])
        keys=['id','username','enabled']
        for k in keys:
            stage='user-'+k
            assert user.get(k)==seed.get(k)
        assert not get('users/'+user['id']+'/federated-identity')
        roles=get('users/'+user['id']+'/role-mappings/realm/composite')
        effective=sorted(r['name'] for r in roles if r['name'] in app_roles)
        stage='user-roles'
        assert effective==sorted(seed['realmRoles'])
        assert not user.get('requiredActions')
        stage='password-seed'
        if values.get('seed'):
            request('/admin/realms/aliss/users/'+user['id']+'/reset-password',
                    {'type':'password','value':values['demo'],'temporary':False},'PUT',token)
        stage='effective-claims'
        form=urllib.parse.urlencode({'client_id':'aliss-case-api','grant_type':'password','username':seed['username'],'password':values['demo']}).encode()
        issued=request('/realms/aliss/protocol/openid-connect/token',form)['access_token']
        payload=issued.split('.')[1]
        claims=json.loads(base64.urlsafe_b64decode(payload+'='*((-len(payload))%4)))
        assert claims['sub']==seed['id'] and claims['clinic']==seed['attributes']['clinic'][0] and claims['role'] in effective
        result.append({k:user[k] for k in keys}|{'attributes':seed['attributes'],'roles':effective})
    stage='realm-contract'
    realm=request('/admin/realms/aliss',token=token)
    policy=values['policy']
    actual_realm={}
    for key,wanted in policy['realm'].items():
        stage='realm-'+key
        value=realm.get(key)
        # The pinned import omits an empty password policy.
        if key=='passwordPolicy' and value=='':value=None
        assert type(value) is type(wanted) and value==wanted
        actual_realm[key]=value
    assert not get('identity-provider/instances')
    stage='realm-flows'
    listed=get('authentication/flows')
    roots={v for k,v in policy['realm'].items() if k.endswith('Flow')}
    definitions={};configs={}
    def definition(flow):
        normalized={k:v for k,v in flow.items() if k not in ('id','description')}
        alias=flow['alias']
        assert alias in policy['flows'] and normalized==policy['flows'][alias]
        if alias in definitions:assert definitions[alias]==normalized
        definitions[alias]=normalized
    for alias in sorted(roots):
        matches=[f for f in listed if f['alias']==alias]
        assert len(matches)==1
        definition(matches[0])
        executions=get('authentication/flows/'+urllib.parse.quote(alias,safe='')+'/executions')
        assert len(executions)<=100
        for execution in executions:
            if execution.get('flowId'):
                definition(get('authentication/flows/'+urllib.parse.quote(execution['flowId'],safe='')))
            if execution.get('authenticationConfig'):
                config=get('authentication/config/'+urllib.parse.quote(execution['authenticationConfig'],safe=''))
                normalized={k:v for k,v in config.items() if k!='id'}
                assert normalized==policy['configs'].get(config['alias'])
                configs[config['alias']]=normalized
    assert definitions==policy['flows'] and configs==policy['configs']
    stage='realm-required-actions'
    actions=sorted([{k:v for k,v in a.items() if k!='name'} for a in get('authentication/required-actions')],key=lambda a:a['alias'])
    assert actions==policy['requiredActions']
    authentication={'realm':actual_realm,'flows':definitions,'configs':configs,'requiredActions':actions}
    clients=get('clients')
    assert {c['clientId'] for c in clients}=={'account','account-console','admin-cli','broker','realm-management','security-admin-console','aliss-case-api','aliss-portal-bff'}
    normalized=[]
    for seed in expected['clients']:
        c=next(c for c in clients if c['clientId']==seed['clientId'])
        c=get('clients/'+c['id'])
        # Pinned Keycloak import defaults are part of the supported contract,
        # including fields absent from the seed JSON. Never learn policy from
        # the source: a custom value must fail before backup/target ingress.
        defaults={
            'standardFlowEnabled':True,'implicitFlowEnabled':False,
            'serviceAccountsEnabled':False,'fullScopeAllowed':True,
            'consentRequired':False,'bearerOnly':False,
            'authenticationFlowBindingOverrides':{},'frontchannelLogout':False,
            'clientAuthenticatorType':'client-secret','surrogateAuthRequired':False,
            'notBefore':0,
            'defaultClientScopes':['acr','basic','email','profile','roles','web-origins'],
            'optionalClientScopes':['address','microprofile-jwt','offline_access','organization','phone'],
            'webOrigins':['http://localhost'],
            'attributes':{'post.logout.redirect.uris':'+'},
        }
        contract={k:seed.get(k,v) for k,v in defaults.items()}
        contract.update({k:seed[k] for k in
                         ['clientId','enabled','publicClient','directAccessGrantsEnabled','protocol','redirectUris']})
        # These optional representations are absent in the pinned seed import.
        # Explicit default values are equivalent; enabled/custom values are not.
        optional={'authorizationServicesEnabled':False,'authorizationSettings':{},
                  'rootUrl':'','baseUrl':'','adminUrl':'','registeredNodes':{}}
        contract.update({k:seed.get(k,v) for k,v in optional.items()})
        stage='client-field-inventory'
        metadata={'id','secret','access','name','description','alwaysDisplayInConsole','nodeReRegistrationTimeout'}
        assert not (set(c)-set(contract)-metadata-{'protocolMappers'})
        actual={}
        for k,wanted in contract.items():
            stage='client-'+k
            value=c.get(k,optional.get(k))
            if isinstance(wanted,list):
                assert isinstance(value,list)
                value=sorted(value);wanted=sorted(wanted)
            if k=='attributes':
                # Only the confidential-client creation timestamp is volatile.
                assert isinstance(value,dict)
                value={field:v for field,v in value.items() if field!='client.secret.creation.time'}
                wanted=wanted|{'realm_client':'false'}
            assert type(value) is type(wanted) and value==wanted
            actual[k]=value
        mappers=[{k:v for k,v in m.items() if k!='id'} for m in c.get('protocolMappers',[])]
        expected_mappers=json.loads(json.dumps(seed['protocolMappers']))
        for mapper in expected_mappers:
            if mapper['protocolMapper']=='oidc-audience-mapper' and seed['clientId']=='aliss-portal-bff':
                mapper['config'].setdefault('userinfo.token.claim','true')
        # Keycloak supplies consentRequired=false on imported mapper models.
        for m in mappers:
            if m.get('consentRequired') is False:m.pop('consentRequired')
        stage='client-mappers'
        assert sorted(mappers,key=lambda x:x['name'])==sorted(expected_mappers,key=lambda x:x['name'])
        normalized.append(actual|{'protocolMappers':expected_mappers})
    print(json.dumps({'authentication':authentication,'users':sorted(result,key=lambda x:x['id']),'clients':sorted(normalized,key=lambda x:x['clientId'])},sort_keys=True))
except Exception:
    print(json.dumps({'error':stage}))
