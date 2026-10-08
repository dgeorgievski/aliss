"""Private logical database reconciliation; preserves full schema and every row."""
import hashlib
import json
import struct
from pathlib import Path
from runtime import ROOT, TABLES, canonical, sha
from private import require

HELPER='python:3.13.12-alpine3.23@sha256:bb1f2fdb1065c85468775c9d680dcd344f6442a2d1181ef7916b60a623f11d40'

def identity(runtime, seed=False):
    from runtime import credentials
    secrets=credentials(runtime.env_file)
    recipe=json.loads((ROOT/'deploy/local/keycloak/realm-aliss.json').read_text())
    payload={'admin':secrets['ALISS_KEYCLOAK_ADMIN_USER'],'password':secrets['ALISS_KEYCLOAK_ADMIN_PASSWORD'],
             'demo':secrets['ALISS_DEMO_PASSWORD'],'recipe':recipe,'seed':seed,
             'policy':json.loads((ROOT/'scripts/recovery/identity-policy.json').read_text())}
    runtime.verify()
    output=runtime.helper(HELPER,['python','-c',(ROOT/'scripts/recovery/identity_probe.py').read_text()],
                          network=runtime.project+'_edge',data=canonical(payload),timeout=180)
    result=json.loads(output)
    require('error' not in result,'identity-'+result.get('error','unknown'))
    return result

def database(runtime, identities, logical=None):
    names=json.loads(runtime.sql("select coalesce(json_agg(tablename order by tablename),'[]') from pg_tables where schemaname='public';"))
    require(names==sorted(TABLES),'schema-table-inventory')
    require(runtime.sql("select count(*) from pg_prepared_xacts;").strip()==b'0','prepared-transaction')
    require(runtime.sql("select count(*) from reporting_migrations where migration='006_report_amendments';").strip()==b'1','migration-marker')
    require(runtime.sql("select count(*) from pg_extension where extname<>'plpgsql';").strip()==b'0','unsupported-extension')
    require(runtime.sql("select count(*) from pg_roles where rolname<>'aliss_app' and rolname not like 'pg_%';").strip()==b'0','unsupported-role')
    require(runtime.sql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname not in ('preserve_final_report','preserve_report_version','report_content_sha256');").strip()==b'0','unsupported-function')
    rows={}
    tables={}
    for name in TABLES:
        # jsonb textual canonicalization is version-bound, nulls and types explicit.
        raw=runtime.sql("set timezone='UTC'; select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from "+name+" t;")
        rows[name]=json.loads(raw)
        tables[name]={'count':len(rows[name]),'sha256':sha(canonical(rows[name]))}
    schema=runtime.exec('postgres','pg_dump','-U','aliss_app','-d','aliss','--schema-only')
    # pg_dump adds random restrict keys on newer clients; exact client is pinned.
    schema=b'\n'.join(line for line in schema.splitlines() if not line.startswith((b'\\restrict ',b'\\unrestrict ')))
    subjects={u['id']:u for u in identities['users']}
    for name, entries in rows.items():
        for row in entries:
            for col,value in row.items():
                if value is not None and (col.endswith('subject_id') or col=='subject_id'):
                    require(value in subjects,'unknown-actor')
                    if 'clinic_id' in row:
                        require(subjects[value]['attributes']['clinic']==[row['clinic_id']],'actor-clinic')
    for row in rows['case_report_versions']:
        f=row['findings'].encode();i=row['impression'].encode()
        computed=sha(b'aliss-report-content-v1\0'+struct.pack('!I',len(f))+f+struct.pack('!I',len(i))+i)
        require(row['content_sha256']==computed and row['hash_format']=='aliss-report-content-v1','report-hash')
    # Constraints are compared in schema and actively checked for unvalidated FKs/checks.
    require(runtime.sql("select count(*) from pg_constraint where not convalidated;").strip()==b'0','unvalidated-constraint')
    require(runtime.sql("select count(*) from case_report_heads h left join case_report_drafts d using(case_id) where d.case_id is not null and (d.revision<>h.last_revision or d.predecessor_version is distinct from h.current_version);").strip()==b'0','report-head')
    if logical is not None:
        validate_relationships(rows,identities,logical)
    seq=runtime.sql("select coalesce(jsonb_agg(to_jsonb(s) order by sequencename),'[]') from pg_sequences s where schemaname='public';")
    return {'format':'aliss-row-json-v1','tables':tables,'schema':sha(schema),'sequences':sha(seq)}

def archive(runtime):
    from runtime import credentials
    secrets=credentials(runtime.env_file)
    runtime.verify()
    result=runtime.helper(HELPER,['python','-c',(ROOT/'scripts/recovery/archive_probe.py').read_text()],
                          network=runtime.project+'_imaging',data=canonical({'password':secrets['ALISS_ORTHANC_PASSWORD']}),timeout=180)
    return json.loads(result)

def validate_relationships(rows, identities, logical):
    """Validate links/hashes without repairing, deleting, or inventing persisted state."""
    users={u['id']:u for u in identities['users']}
    directory={r['subject_id']:r for r in rows['assignment_directory']}
    catalog={r['catalog_id']:r for r in rows['demo_studies']}
    cases={r['case_id']:r for r in rows['cases']}
    uploads={r['upload_id']:r for r in rows['study_uploads']}
    for d in directory.values():
        require(d['subject_id'] in users and users[d['subject_id']]['roles']==['radiologist']
                and users[d['subject_id']]['attributes']['clinic']==[d['clinic_id']],'directory-identity')
    for c in cases.values():
        if c['assigned_radiologist_subject_id'] is not None:
            d=directory.get(c['assigned_radiologist_subject_id'])
            require(d is not None and d['clinic_id']==c['clinic_id'],'assignment-relationship')
        if c['demo_study_id'] is not None:
            d=catalog.get(c['demo_study_id'])
            require(d is not None and d['clinic_id']==c['clinic_id'] and d['study_uid']==c['study_uid']
                    and d['ready'],'case-catalog')
    archive_instances={}
    for opaque,instance in logical['instances'].items():
        series=logical['series'].get(instance['ParentSeries'])
        require(series is not None and opaque in series['Instances'],'archive-series')
        study=logical['studies'].get(series['ParentStudy'])
        require(study is not None and instance['ParentSeries'] in study['Series'],'archive-study')
        uid=instance['MainDicomTags']['SOPInstanceUID']
        require(uid not in archive_instances,'archive-duplicate-uid')
        archive_instances[uid]=(study['MainDicomTags']['StudyInstanceUID'],series['MainDicomTags']['SeriesInstanceUID'],instance['sha256'])
    require(sum(len(s['Instances']) for s in logical['series'].values())==len(archive_instances),'archive-instance-count')
    require(sum(len(s['Series']) for s in logical['studies'].values())==len(logical['series']),'archive-series-count')
    accounted=set()
    for i in rows['demo_instances']:
        d=catalog[i['catalog_id']]
        actual=archive_instances.get(i['instance_uid'])
        require(actual is not None and actual[:2]==(d['study_uid'],i['series_uid']),'catalog-instance')
        accounted.add(i['instance_uid'])
    claims={c['uid']:c['upload_id'] for c in rows['upload_uid_claims']}
    expected_claims={}
    for u in uploads.values():
        require(u['creator'] in users and users[u['creator']]['attributes']['clinic']==[u['clinic_id']]
                and users[u['creator']]['roles']==['clinic-user'],'upload-creator')
        manifest=u['manifest']
        if manifest is None:
            require(u['status']!='ready','upload-manifest')
            continue
        expected={manifest['studyUid']}
        for i in manifest['instances']:
            expected.update((i['seriesUid'],i['instanceUid']))
            actual=archive_instances.get(i['instanceUid'])
            if actual:
                require(actual==(manifest['studyUid'],i['seriesUid'],i['sha256']),'upload-bytes')
                accounted.add(i['instanceUid'])
            if u['status']=='ready':require(actual is not None,'ready-instance-missing')
        for uid in expected:
            require(uid not in expected_claims,'claim-collision')
            expected_claims[uid]=u['upload_id']
        if u['status']=='ready':
            d=catalog.get(u['catalog_id'])
            require(d is not None and d['ready'] and d['clinic_id']==u['clinic_id']
                    and d['study_uid']==manifest['studyUid'],'upload-catalog')
            expected_instances={(i['seriesUid'],i['instanceUid']) for i in manifest['instances']}
            require(expected_instances=={(i['series_uid'],i['instance_uid']) for i in rows['demo_instances'] if i['catalog_id']==u['catalog_id']},'upload-catalog-inventory')
    require(claims==expected_claims,'claim-inventory')
    require(accounted==set(archive_instances),'unaccounted-archive')
    for d in catalog.values():
        if d['ready']:require(any(i['catalog_id']==d['catalog_id'] for i in rows['demo_instances']),'empty-ready-study')
    for h in rows['case_report_heads']:
        versions=sorted((r for r in rows['case_report_versions'] if r['case_id']==h['case_id']),key=lambda x:x['version_number'])
        require([v['version_number'] for v in versions]==list(range(1,len(versions)+1)),'report-chain')
        require(h['current_version']==(len(versions) or None),'report-current-version')
    for event in rows['report_audit_events']:
        require(event['case_id'] in cases,'audit-case')
        version=event.get('report_version')
        if version is not None:
            require(any(v['case_id']==event['case_id'] and v['version_number']==version for v in rows['case_report_versions']),'audit-version')
