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
    assert realm['enabled'] is True and realm.get('registrationAllowed',False) is False
    assert not get('identity-provider/instances')
    clients=get('clients')
    assert {c['clientId'] for c in clients}=={'account','account-console','admin-cli','broker','realm-management','security-admin-console','aliss-case-api','aliss-portal-bff'}
    normalized=[]
    for seed in expected['clients']:
        c=next(c for c in clients if c['clientId']==seed['clientId'])
        c=get('clients/'+c['id'])
        stage='client-flow-defaults'
        defaults={'standardFlowEnabled':True,'implicitFlowEnabled':False,'serviceAccountsEnabled':False,'fullScopeAllowed':True}
        assert all(c.get(k)==seed.get(k,v) for k,v in defaults.items())
        keys=['clientId','enabled','publicClient','directAccessGrantsEnabled','protocol','redirectUris']
        keys += [k for k in ['standardFlowEnabled','implicitFlowEnabled','serviceAccountsEnabled','webOrigins','attributes'] if k in seed]
        stage='client-fields'
        for k in keys:
            stage='client-'+k
            if isinstance(seed.get(k),list):
                c[k]=sorted(c.get(k,[]));seed[k]=sorted(seed[k])
            if k=='attributes':
                for field,value in seed[k].items():
                    stage='client-attribute-'+field
                    assert c.get(k,{}).get(field)==value
                # The imported confidential client gets a creation timestamp.
                actual={field:value for field,value in c.get(k,{}).items() if field!='client.secret.creation.time'}
                stage='client-extra-attributes'
                assert actual==seed[k]|{'realm_client':'false'}
                c[k]=actual
            else:
                assert c.get(k)==seed.get(k)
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
        normalized.append({k:c[k] for k in keys}|{'protocolMappers':expected_mappers})
    print(json.dumps({'users':sorted(result,key=lambda x:x['id']),'clients':sorted(normalized,key=lambda x:x['clientId'])},sort_keys=True))
except Exception:
    print(json.dumps({'error':stage}))
