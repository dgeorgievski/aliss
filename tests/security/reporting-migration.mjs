// Isolated populated migration and independent canonical-hash checks.
// Creates a disposable DB only inside an explicitly dedicated Compose project.
// Run: COMPOSE_PROJECT_NAME=aliss31-qas-20261001 node tests/security/reporting-migration.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
const project=process.env.COMPOSE_PROJECT_NAME;
assert.match(project??'',/^aliss31-(qas|rehearsal)-[a-z0-9-]+$/);
const database='report_migration_'+randomUUID().replaceAll('-','');
const run=(db,input)=>execFileSync('./scripts/compose-local.sh',['-p',project,'exec','-T','postgres','psql','-X','-q','-U','aliss_app','-d',db,'-At','--set','ON_ERROR_STOP=1'],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
const sql=input=>run(database,input);
const quote=text=>"'"+text.replaceAll("'","''")+"'";
const migration=readFileSync('deploy/local/postgres/006_report_amendments.sql','utf8');
function canonicalHash(findings,impression){
 const chunks=[Buffer.from('aliss-report-content-v1\0','ascii')];
 for(const text of [findings,impression]){const bytes=Buffer.from(text,'utf8'),length=Buffer.alloc(4);length.writeUInt32BE(bytes.length);chunks.push(length,bytes);}
 return createHash('sha256').update(Buffer.concat(chunks)).digest('hex');
}
const finalId=randomUUID(),draftId=randomUUID();
const snapshot=()=>sql(`select json_build_object('legacy',(select json_agg(r order by case_id) from case_reports r),'head',(select json_agg(h order by case_id) from case_report_heads h),'draft',(select json_agg(d order by case_id) from case_report_drafts d),'versions',(select json_agg(v order by case_id,version_number) from case_report_versions v),'audit',(select json_agg(a order by event_id) from report_audit_events a),'marker',(select json_agg(m order by migration) from reporting_migrations m));`);
let created=false;
try {
 run('postgres',`create database ${database};`);created=true;
 sql(readFileSync('deploy/local/postgres/001_case_workflow.sql','utf8'));
 sql(readFileSync('deploy/local/postgres/005_basic_reporting.sql','utf8'));
 const findings='Clearly fictional old final 🧪\r\n  exact whitespace  ',impression='Fictional impression e\u0301';
 sql(`insert into cases(case_id,clinic_id,study_uid,state,assigned_radiologist_subject_id,created_by_subject_id,version) values
 ('${finalId}','clinic-a','2.25.31.1','assigned','synthetic-author','synthetic-migration',1),
 ('${draftId}','clinic-a','2.25.31.2','assigned','synthetic-author','synthetic-migration',1);
 insert into case_reports(case_id,state,revision,findings,impression,author_subject_id,updated_at,finalized_at) values
 ('${finalId}','Final',7,${quote(findings)},${quote(impression)},'synthetic-original-author','2026-01-02T03:04:05Z','2026-01-02T03:04:05Z'),
 ('${draftId}','Draft',3,'Fictional unsaved-final draft','Fictional draft impression','synthetic-draft-author','2026-01-01T00:01:02Z',null);
 insert into report_audit_events(event_id,case_id,clinic_id,actor_subject_id,action,report_revision,correlation_id,occurred_at)
 values('${randomUUID()}','${finalId}','clinic-a','synthetic-original-author','report.finalized',7,'synthetic-historical','2026-01-02T03:04:05Z');`);
 const legacyBefore=sql('select json_agg(r order by case_id) from case_reports r;');
 const auditBefore=sql('select json_agg(row(case_id,clinic_id,actor_subject_id,action,report_revision,correlation_id,occurred_at) order by event_id) from report_audit_events;');
 // Deliberately conflicting partial-state head forces failure after target inserts.
 // The failed migration must roll back its DDL, audit alterations and copied versions.
 sql(`create table case_report_heads(case_id uuid primary key references cases(case_id),last_revision bigint not null,current_version bigint);insert into case_report_heads values('${finalId}',7,null);`);
 let failed=false;try{sql(migration);}catch{failed=true;}assert.ok(failed);
 assert.equal(sql("select to_regclass('case_report_versions') is null;"),'t');
 assert.equal(sql("select to_regclass('reporting_migrations') is null;"),'t');
 assert.equal(sql("select count(*) from information_schema.columns where table_name='report_audit_events' and column_name='report_version';"),'0');
 assert.equal(sql('select json_agg(r order by case_id) from case_reports r;'),legacyBefore);
 sql('drop table case_report_heads;');console.log('PASS failed migration rolls back schema, copied snapshots and audit changes');
 sql(migration);
 assert.equal(sql('select json_agg(r order by case_id) from case_reports r;'),legacyBefore);
 assert.equal(sql('select json_agg(row(case_id,clinic_id,actor_subject_id,action,report_revision,correlation_id,occurred_at) order by event_id) from report_audit_events;'),auditBefore);
 assert.equal(sql(`select count(*) from case_reports r join case_report_versions v using(case_id) where r.state='Final' and v.version_number=1 and v.finalized_revision=r.revision and v.findings=r.findings and v.impression=r.impression and v.author_subject_id=r.author_subject_id and v.finalized_at=r.finalized_at and v.amendment_reason is null and v.predecessor_version is null;`),'1');
 assert.equal(sql(`select count(*) from case_reports r join case_report_drafts d using(case_id) where r.state='Draft' and d.revision=r.revision and d.findings=r.findings and d.impression=r.impression and d.author_subject_id=r.author_subject_id and d.updated_at=r.updated_at and d.amendment_reason is null and d.predecessor_version is null;`),'1');
 assert.equal(sql(`select content_sha256 from case_report_versions where case_id='${finalId}';`),canonicalHash(findings,impression));
 console.log('PASS populated legacy Final/Draft migration preserves exact content, attribution, time, revisions and old audit');
 const vectors=[['',''],['ab','c'],['a','bc'],['x\r\ny','z'],['x\ny','z'],['  x  ',' y '],['🧪','e\u0301'],['\u00e9','a|b\n"'],['a|b','c']];
 // Frozen independently with Python hashlib + struct.pack('>I', UTF-8 byte count).
 const fixed=[
 '27e4fbf9e93f1134c64f994da62845e24573c71bffa58b1eb5b172d84da58970',
 '260889b228c64fd3eae6950c6c1a97aad271ab0a0cba3bba1a8e1aabb1b63a65',
 'f4294eb92a2cd390d949168b3f571bea128e9b5176aed98c20a22bad06da56b3',
 'bb89e308d89769975de75128449562ee08dc52db4f90203cc3a4c8ce5c828047',
 '8207e7a85b4e8d1900778a040db79d4082c90949a225a5e54c526e36cc2eb743',
 '6fc77e99796b75177d88d01ec763bc4759750656619a916045355c60e7a328ed',
 '508e88b915a7961767b46ad430f00b6f085364dab3f6e1c07cf9c75608c182e4',
 '993ddad682d9413e6079c1814b484631b714f686b57f4914447b4a795d531724',
 '5c51bd4c6f4bf7d548562c80d545bbf01fcd784ec703cc7a665c1b98a68fc0d3'];
 const hashes=[];
 for(const [index,[a,b]] of vectors.entries()){const expected=fixed[index];assert.equal(canonicalHash(a,b),expected);assert.equal(sql(`select report_content_sha256(${quote(a)},${quote(b)});`),expected);hashes.push(expected);}
 assert.notEqual(hashes[1],hashes[2]);assert.notEqual(hashes[3],hashes[4]);assert.equal(new Set(hashes).size,vectors.length);
 console.log('PASS independent exact-byte UTF-8 hash vectors: empty, length ambiguity, CRLF/LF, whitespace, astral Unicode, decomposed Unicode and delimiters');
 const first=snapshot();sql(migration);assert.equal(snapshot(),first);
 // Simulate post-cutover lifecycle for migrated Draft and Final. Never write legacy source.
 sql(`begin;
 insert into case_report_versions(case_id,version_number,finalized_revision,findings,impression,author_subject_id,finalized_at,hash_format,content_sha256)
 select case_id,1,revision,findings,impression,'synthetic-new-author',now(),'aliss-report-content-v1',report_content_sha256(findings,impression) from case_report_drafts where case_id='${draftId}';
 update case_report_heads set current_version=1 where case_id='${draftId}';delete from case_report_drafts where case_id='${draftId}';
 insert into case_report_drafts(case_id,revision,findings,impression,author_subject_id,updated_at,predecessor_version,amendment_reason)
 select case_id,8,findings,impression,'synthetic-amender',now(),1,'Fictional amendment reason' from case_report_versions where case_id='${finalId}';
 update case_report_heads set last_revision=8 where case_id='${finalId}';commit;`);
 const active=snapshot();sql(migration);assert.equal(snapshot(),active);assert.equal(sql(`select count(*) from case_report_drafts where case_id='${draftId}';`),'0');
 sql(`begin;
 insert into case_report_versions(case_id,version_number,finalized_revision,findings,impression,author_subject_id,finalized_at,predecessor_version,amendment_reason,hash_format,content_sha256)
 select case_id,2,revision,findings,impression,author_subject_id,now(),predecessor_version,amendment_reason,'aliss-report-content-v1',report_content_sha256(findings,impression) from case_report_drafts where case_id='${finalId}';
 update case_report_heads set current_version=2 where case_id='${finalId}';delete from case_report_drafts where case_id='${finalId}';commit;`);
 const after=snapshot();sql(migration);assert.equal(snapshot(),after);
 console.log('PASS migration rerun after draft finalization, active amendment and amendment finalization cannot restore stale source rows');
 let rejected=false;try{sql(`update case_reports set findings='Fictional prohibited change' where case_id='${finalId}';`);}catch{rejected=true;}assert.ok(rejected);
 console.log('PASS retained legacy final protection');
} catch(error){console.error('FAIL isolated reporting migration check '+error.name);process.exitCode=1;}
finally{if(created)run('postgres',`drop database ${database};`);}
