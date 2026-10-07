// Focused report-boundary checks. Only synthetic cases in an explicitly dedicated Compose project.
// Run only against a dedicated runtime built from the reviewed commit.
// Run: COMPOSE_PROJECT_NAME=aliss31-qas-20261001 node tests/security/reporting-api.mjs
import { chromium } from '../../apps/portal-web/node_modules/playwright/index.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import http from 'node:http';
import assert from 'node:assert/strict';
const project = process.env.COMPOSE_PROJECT_NAME;
assert.match(project ?? '', /^aliss(?:27|31)-(qas|rehearsal)-[a-z0-9-]+$/);
const target = new URL(process.env.REPORT_ORIGIN ?? 'http://127.0.0.1:8080');
assert.equal(target.protocol,'http:');assert.ok(['127.0.0.1','localhost','[::1]'].includes(target.hostname));assert.ok(target.port && Number(target.port)>0);assert.equal(target.username,'');assert.equal(target.password,'');assert.equal(target.pathname,'/');assert.equal(target.search,'');assert.equal(target.hash,'');
const origin=target.origin;
const env = Object.fromEntries(readFileSync('deploy/local/.env','utf8').split('\n').filter(x=>x && !x.startsWith('#') && x.includes('=')).map(x=>{const p=x.indexOf('=');return [x.slice(0,p),x.slice(p+1).replace(/^['"]|['"]$/g,'')]}));
const sql = text => execFileSync('./scripts/compose-local.sh',['-p',project,'exec','-T','postgres','psql','-U','aliss_app','-d','aliss','-At','--set','ON_ERROR_STOP=1'],{input:text,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
let caseId = randomUUID();
const otherCase = randomUUID();
sql(`insert into cases(case_id,clinic_id,study_uid,state,assigned_radiologist_subject_id,created_by_subject_id,version) values ('${caseId}','clinic-a','2.25.${BigInt('0x'+caseId.replaceAll('-',''))}','assigned','10000000-0000-0000-0000-000000000001','synthetic-report-check',1),('${otherCase}','clinic-b','2.25.${BigInt('0x'+otherCase.replaceAll('-',''))}','assigned','20000000-0000-0000-0000-000000000001','synthetic-report-check',1);`);
async function lockedCase(action) {
 const proc=spawn('./scripts/compose-local.sh',['-p',project,'exec','-T','postgres','psql','-U','aliss_app','-d','aliss','-At','--set','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});
 const exited=new Promise(resolve=>proc.on('exit',resolve));let output='';
 const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('lock-timeout')),5000);proc.stdout.on('data',chunk=>{output+=chunk;if(output.includes('held')){clearTimeout(timer);resolve();}})});
 proc.stdin.end(`begin; select case_id from cases where case_id='${caseId}' for update; select 'held'; select pg_sleep(3); rollback;`);
 await ready;try{return await action();}finally{await exited;}
}
const proxy = process.env.REPORT_PROXY;
if(proxy) assert.match(proxy, /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]+$/);
const browser = await chromium.launch({channel:'chrome', ...(proxy ? {proxy:{server:proxy,bypass:'<-loopback>'}} : {})});
const sessions = [];
const deniedSessions=[];
let phase='bootstrap';
async function login(user) {
 phase='login '+(user??'anonymous');
 const context = await browser.newContext(); sessions.push(context);
 const page = await context.newPage(); await page.goto(origin);
 if(user){await page.getByRole('button',{name:'Sign in with Keycloak'}).click();await page.locator('#username').fill(user);await page.locator('#password').fill(env.ALISS_DEMO_PASSWORD);await page.locator('#kc-login').click();await page.waitForURL(u=>u.origin===origin&&!u.pathname.includes('signin-oidc'));}
 await page.waitForLoadState('networkidle');
 phase='session '+(user??'anonymous');
 const sessionResponse=await context.request.get(origin+'/auth/session');
 assert.equal(sessionResponse.status(),200,'session response HTTP status');
 assert.ok((sessionResponse.headers()['content-type']??'').includes('json'),'session response JSON');
 const session=await sessionResponse.json();
 assert.equal(session.authenticated,Boolean(user));
 return {context,page, csrf:session.antiforgeryToken};
}
const path = id=>`/bff/cases/${id}/report`;
async function req(s,method,suffix='',data,revision,extra={}) {
 s.csrf=(await (await s.context.request.get(origin+'/auth/session')).json()).antiforgeryToken;
 const headers={Origin:origin,'Content-Type':'application/json','X-CSRF-TOKEN':s.csrf,...(revision===undefined?{}:{'If-Match':`"${revision}"`}),...extra};
 return s.context.request.fetch(origin+path(caseId)+suffix,{method,headers,...(data===undefined?{}:{data})});
}
async function chunkedOversize(s) {
 const cookies=(await s.context.cookies(origin)).map(c=>c.name+'='+c.value).join('; ');
 return new Promise((resolve,reject)=>{const r=http.request(proxy ?? origin,{path:proxy ? origin+path(caseId) : path(caseId),method:'PUT',headers:{Host:new URL(origin).host,Cookie:cookies,Origin:origin,'X-CSRF-TOKEN':s.csrf,'If-Match':'"0"','Content-Type':'application/json','Transfer-Encoding':'chunked'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});r.on('error',reject);r.write('{"findings":"');r.write('x'.repeat(140000));r.end('","impression":"x"}');});
}
async function status(response,expected,label){phase=label;if(response.status()!==expected){let code;try{code=(await response.json()).code}catch{}console.error('status-failure '+label+' code='+code);}assert.equal(response.status(),expected,label);if(!label.startsWith('history page '))console.log(`PASS ${label}`);return response;}
// Independent canonical encoder: no trimming, newline conversion or normalization.
function reportHash(findings,impression) {
 const fields=[findings,impression].map(text=>Buffer.from(text,'utf8'));
 const chunks=[Buffer.from('aliss-report-content-v1\0','ascii')];
 for(const field of fields){const length=Buffer.alloc(4);length.writeUInt32BE(field.length);chunks.push(length,field);}
 return createHash('sha256').update(Buffer.concat(chunks)).digest('hex');
}
function reportSnapshot() {
 return sql(`select json_build_object('head',(select row_to_json(h) from case_report_heads h where case_id='${caseId}'),'draft',(select row_to_json(d) from case_report_drafts d where case_id='${caseId}'),'versions',(select json_agg(v order by version_number) from case_report_versions v where case_id='${caseId}'),'audit',(select json_agg(a order by occurred_at,event_id) from report_audit_events a where case_id='${caseId}'));`);
}
function assertProtected(response){assert.match(response.headers()['cache-control']??'',/no-store/);}
async function expectDenied(s,method,suffix,data,revision) {
 const r=await req(s,method,suffix,data,revision);assert.ok([401,403,404].includes(r.status()));
 const text=await r.text();for(const marker of [draft.findings,amendment.findings,amendment.reason])assert.ok(!text.includes(marker));
}
const amendment={findings:'Clearly fictional amended findings 🧪\r\nline two',impression:'Clearly fictional amended impression e\u0301',reason:'Clearly fictional correction <script>reason</script>'};
const draft = {findings:'Clearly fictional demo findings <script>fictional</script>',impression:'Clearly fictional demo impression'};
try {
 const rad=await login('radiologist-a-1');
 const clinic=await login('clinic-user-a');
 const dispatcher=await login('dispatcher-a');
 const reassign=()=>dispatcher.context.request.put(origin+`/bff/cases/${caseId}/assignment`,{headers:{Origin:origin,'X-CSRF-TOKEN':dispatcher.csrf,'If-Match':'"1"'},data:{radiologistSubjectId:'10000000-0000-0000-0000-000000000002'}});
 await status(await req(rad,'GET'),200,'assigned absent draft read');
 assert.equal(sql(`select count(*) from case_report_drafts where case_id='${caseId}';`),'0');
 for(const username of ['radiologist-a-2','radiologist-b-1','clinic-user-b','dispatcher-a','administrator-a',null]) {
  const s=await login(username);deniedSessions.push(s);
  for(const [method,suffix,data] of [['GET','',undefined],['PUT','',draft],['POST','/finalize',{}]]) {
   const r=await req(s,method,suffix,data,0);assert.ok([401,403,404].includes(r.status()),`${username??'anonymous'} ${method} denied`);assert.ok(!(await r.text()).includes(draft.findings));
  }
  console.log(`PASS direct denial ${username??'anonymous'}`);
 }
 await status(await rad.context.request.get(origin+path(otherCase)),404,'cross-clinic substituted case denied');
 await status(await req(clinic,'GET'),404,'clinic draft denied');
 await status(await req(clinic,'PUT','',draft,0),403,'origin clinic draft edit denied');
 await status(await req(clinic,'POST','/finalize',{},0),403,'origin clinic finalize denied');
 await status(await req(rad,'PUT','',draft,0,{'X-CSRF-TOKEN':''}),403,'missing csrf');
 await status(await req(rad,'PUT','',draft,0,{Origin:'https://invalid.example'}),403,'wrong origin');
 await status(await req(rad,'PUT','',draft),428,'missing revision');
 await status(await req(rad,'PUT','',draft,0,{'If-Match':'bogus'}),400,'malformed revision');
 for(const data of [{findings:'\ud800',impression:'x'},{findings:null,impression:'x'},{findings:42,impression:'x'},{findings:'x'.repeat(10001),impression:'x'}]) await status(await req(rad,'PUT','',data,0),400,'invalid fields');
 await status(await req(rad,'PUT','',{findings:'x',impression:'x',padding:'x'.repeat(140000)},0),413,'bounded request body');
 assert.equal(await chunkedOversize(rad),413);console.log('PASS chunked body bounded');
 const first=await Promise.all([req(rad,'PUT','',{findings:'',impression:''},0),req(rad,'PUT','',{findings:'',impression:''},0)]);
 assert.deepEqual(first.map(r=>r.status()).sort(),[200,412]);console.log('PASS concurrent first save serialized');
 await status(await req(rad,'POST','/finalize',{},1),400,'blank final denied');
 const race=await Promise.all([req(rad,'PUT','',draft,1),req(rad,'PUT','',draft,1)]);
 assert.deepEqual(race.map(r=>r.status()).sort(),[200,412]);console.log('PASS same revision concurrent save one winner');
 await status(await req(rad,'POST','/finalize',{},1),412,'stale final denied');
 const saved=await (await req(rad,'GET','/draft')).json();assert.equal(saved.revision,2);assert.equal(saved.findings,draft.findings);
 console.log('PASS persisted exact draft');
 sql(`update cases set assigned_radiologist_subject_id='10000000-0000-0000-0000-000000000002' where case_id='${caseId}';`);
 try {await status(await req(rad,'PUT','',draft,2),403,'former assignee denied after current assignment changes');for(const [method,suffix,data] of [['GET','/draft'],['GET','/versions'],['GET','/versions/1'],['POST','/amendments',{reason:amendment.reason}]])await expectDenied(rad,method,suffix,data,2);}finally{sql(`update cases set assigned_radiologist_subject_id='10000000-0000-0000-0000-000000000001' where case_id='${caseId}';`);}

 await status(await reassign(),409,'draft reassignment prohibited');
 sql(`create or replace function report_check_fail_audit() returns trigger language plpgsql as $$ begin if new.case_id='${caseId}' and new.action='report.finalized' then raise exception 'synthetic audit unavailable'; end if; return new; end $$; create trigger report_check_fail_audit before insert on report_audit_events for each row execute function report_check_fail_audit();`);
 try {
  await status(await req(rad,'POST','/finalize',{},2),503,'audit failure safely rejected');
  assert.equal(sql(`select count(*) from case_report_drafts where case_id='${caseId}';`),'1');
  assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.finalized';`),'0');
  console.log('PASS audit failure atomic rollback');
 } finally {sql('drop trigger report_check_fail_audit on report_audit_events; drop function report_check_fail_audit();');}
 const finalRace=await Promise.all([req(rad,'POST','/finalize',{},2),req(rad,'POST','/finalize',{},2)]);
 assert.deepEqual(finalRace.map(r=>r.status()),[200,200]);
 assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.finalized';`),'1');
 const final=await finalRace[0].json();assert.equal(final.state,'Final');assert.equal(final.revision,2);assert.equal(final.findings,draft.findings);assert.ok(final.finalizedAt);assert.equal(final.authorSubjectId,'10000000-0000-0000-0000-000000000001');console.log('PASS repeated finalize exact author time revision');
 await status(await req(rad,'PUT','',draft,2),409,'final immutable API');
 for(const s of deniedSessions){for(const [method,suffix,data] of [['GET','',undefined],['PUT','',draft],['POST','/finalize',{}]]){const denied=await req(s,method,suffix,data,2);assert.ok([401,403,404].includes(denied.status()));assert.ok(!(await denied.text()).includes(draft.findings));}}console.log('PASS finalized direct denial matrix');
 assert.equal(final.versionNumber,1);assert.equal(final.currentVersion,1);assert.equal(final.hashFormat,'aliss-report-content-v1');assert.equal(final.contentSha256,reportHash(draft.findings,draft.impression));
 const visible=await (await status(await req(clinic,'GET'),200,'origin clinic final read')).json();assert.equal(visible.findings,draft.findings);
 const list=await clinic.context.request.get(origin+'/bff/cases/mine');await status(list,200,'clinic availability list');const body=await list.json();assert.equal(body.items.find(x=>x.caseId===caseId)?.reportAvailable,true);
 await status(await reassign(),409,'final reassignment prohibited');
 for(const query of ['?limit=0','?limit=501','?cursor=malformed']) await status(await clinic.context.request.get(origin+'/bff/cases/mine'+query),400,'invalid pagination');assert.ok(!JSON.stringify(body).includes(draft.findings));
 let rejected=false;try{sql(`update case_report_versions set findings='synthetic disallowed edit' where case_id='${caseId}';`);}catch{rejected=true;}assert.ok(rejected);console.log('PASS final database update denied');
 rejected=false;try{sql(`delete from case_report_versions where case_id='${caseId}';`);}catch{rejected=true;}assert.ok(rejected);console.log('PASS final database delete denied');
 // Every new route independently authorizes before revealing metadata or content.
 const newDeniedRoutes=[['GET','/draft'],['GET','/versions'],['GET','/versions/1'],['POST','/amendments',{reason:amendment.reason}]];
 for(const s of deniedSessions)for(const [method,suffix,data] of newDeniedRoutes)await expectDenied(s,method,suffix,data,2);
 await expectDenied(clinic,'GET','/draft');await expectDenied(clinic,'POST','/amendments',{reason:amendment.reason},2);
 for(const reason of [undefined,null,42,'',' \r\n ','x'.repeat(10001),'\ud800'])await status(await req(rad,'POST','/amendments',{reason},2),400,'invalid amendment reason');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason}),428,'amendment missing revision');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason},2,{'If-Match':'bogus'}),400,'amendment malformed revision');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason},1),412,'amendment stale final revision');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason},2,{'X-CSRF-TOKEN':''}),403,'amendment missing csrf');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason},2,{Origin:'https://invalid.example'}),403,'amendment foreign origin');
 await status(await req(rad,'POST','/amendments',{reason:amendment.reason,padding:'x'.repeat(140000)},2),413,'amendment bounded body');

 async function auditRollback(action,request) {
  const before=reportSnapshot();
  sql(`create or replace function report_check_fail_audit() returns trigger language plpgsql as $$ begin if new.case_id='${caseId}' and new.action='${action}' then raise exception 'synthetic audit unavailable'; end if; return new; end $$; create trigger report_check_fail_audit before insert on report_audit_events for each row execute function report_check_fail_audit();`);
  try {await status(await request(),503,'audit rollback '+action);assert.equal(reportSnapshot(),before);}
  finally {sql('drop trigger report_check_fail_audit on report_audit_events; drop function report_check_fail_audit();');}
 }
 await auditRollback('report.amendment_started',()=>req(rad,'POST','/amendments',{reason:amendment.reason},2));
 const begins=await Promise.all([req(rad,'POST','/amendments',{reason:amendment.reason},2),req(rad,'POST','/amendments',{reason:amendment.reason},2)]);
 const beginStatuses=begins.map(r=>r.status()).sort();assert.equal(beginStatuses[0],200);assert.ok([409,412].includes(beginStatuses[1]));
 assert.equal(sql(`select count(*) from case_report_drafts where case_id='${caseId}';`),'1');
 assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.amendment_started';`),'1');
 const opened=await(await req(rad,'GET','/draft')).json();assert.equal(opened.state,'Draft');assert.equal(opened.revision,3);assert.equal(opened.predecessorVersion,1);assert.equal(opened.amendmentReason,amendment.reason);assert.equal(opened.findings,final.findings);
 await status(await req(rad,'PUT','',amendment,2),412,'prior draft revision cannot match amendment');
 await auditRollback('report.draft_saved',()=>req(rad,'PUT','',amendment,3));
 const amendedSave=await(await status(await req(rad,'PUT','',amendment,3),200,'amendment saved')).json();assert.equal(amendedSave.revision,4);assert.equal(amendedSave.amendmentReason,amendment.reason);
 const reopened=await(await req(rad,'GET','/draft')).json();assert.equal(reopened.findings,amendment.findings);assert.equal(reopened.revision,4);
 const protectedClinic=await status(await req(clinic,'GET'),200,'clinic sees prior final during amendment');assertProtected(protectedClinic);
 const during=await protectedClinic.json();assert.equal(during.findings,final.findings);assert.equal(during.versionNumber,1);assert.equal(during.currentVersion,1);assert.equal(during.amendmentReason,null);
 const duringHistoryResponse=await status(await req(clinic,'GET','/versions'),200,'clinic finalized history during draft');assertProtected(duringHistoryResponse);
 const duringHistory=await duringHistoryResponse.json();assert.equal(duringHistory.items.length,1);assert.equal(duringHistory.currentVersion,1);
 for(const entry of duringHistory.items){assert.ok(!('findings' in entry));assert.ok(!('impression' in entry));assert.ok(!JSON.stringify(entry).includes(amendment.reason));}
 const duringList=await(await clinic.context.request.get(origin+'/bff/cases/mine')).json();assert.equal(duringList.items.find(x=>x.caseId===caseId)?.reportAvailable,true);assert.ok(!JSON.stringify(duringList).includes(amendment.reason));
 await expectDenied(clinic,'GET','/draft');
 const beforeRetry=reportSnapshot();const oldRetry=await(await status(await req(rad,'POST','/finalize',{},2),200,'delayed v1 finalization retry')).json();assert.equal(oldRetry.versionNumber,1);assert.equal(oldRetry.currentVersion,1);assert.equal(oldRetry.revision,2);assert.equal(reportSnapshot(),beforeRetry);
 await auditRollback('report.finalized',()=>req(rad,'POST','/finalize',{},4));
 const amendedFinalRace=await Promise.all([req(rad,'POST','/finalize',{},4),req(rad,'POST','/finalize',{},4)]);assert.deepEqual(amendedFinalRace.map(r=>r.status()),[200,200]);
 const v2=await amendedFinalRace[0].json();assert.equal(v2.versionNumber,2);assert.equal(v2.currentVersion,2);assert.equal(v2.predecessorVersion,1);assert.equal(v2.revision,4);assert.equal(v2.amendmentReason,amendment.reason);assert.equal(v2.findings,amendment.findings);assert.equal(v2.hashFormat,'aliss-report-content-v1');assert.equal(v2.contentSha256,reportHash(amendment.findings,amendment.impression));assert.equal(v2.authorSubjectId,final.authorSubjectId);assert.ok(v2.finalizedAt);
 assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.finalized';`),'2');assert.equal(sql(`select count(*) from case_report_drafts where case_id='${caseId}';`),'0');
 const v1=await(await status(await req(clinic,'GET','/versions/1'),200,'historical v1 clinic read')).json();
 for(const key of ['findings','impression','authorSubjectId','finalizedAt','revision','hashFormat','contentSha256','amendmentReason','versionNumber','predecessorVersion'])assert.deepEqual(v1[key],final[key]);assert.equal(v1.currentVersion,2);
 assert.equal((await(await req(clinic,'GET')).json()).versionNumber,2);
 const beforeHistoricalRetry=reportSnapshot();const historicalRetry=await(await req(rad,'POST','/finalize',{},2)).json();assert.equal(historicalRetry.versionNumber,1);assert.equal(historicalRetry.currentVersion,2);assert.equal(reportSnapshot(),beforeHistoricalRetry);
 for(const s of deniedSessions)for(const [method,suffix,data] of [...newDeniedRoutes,['GET','/versions/2']])await expectDenied(s,method,suffix,data,4);
 for(const query of ['?limit=0','?limit=51','?limit=-1','?limit=abc','?before=0','?before=-1','?before=abc','?before=9223372036854775808'])await status(await req(rad,'GET','/versions'+query),400,'invalid bounded version pagination');
 for(const [version,expected] of [['0',400],['-1',400],['nope',404],['9223372036854775808',404]])await status(await req(rad,'GET','/versions/'+version),expected,'invalid version reference');
 await status(await req(rad,'GET','/versions/999'),404,'absent authorized version');
 for(const change of ["findings='synthetic prohibited edit'","amendment_reason='synthetic prohibited reason'","content_sha256=repeat('0',64)","author_subject_id='synthetic prohibited actor'","finalized_at=now()"]){
  let blocked=false;try{sql(`update case_report_versions set ${change} where case_id='${caseId}';`);}catch{blocked=true;}assert.ok(blocked);
 }
 let blockedDelete=false;try{sql(`delete from case_report_versions where case_id='${caseId}';`);}catch{blockedDelete=true;}assert.ok(blockedDelete);
 let blockedPointer=false;try{sql(`update case_report_heads set current_version=999 where case_id='${caseId}';`);}catch{blockedPointer=true;}assert.ok(blockedPointer);
 let blockedPredecessor=false;try{sql(`insert into case_report_drafts(case_id,revision,findings,impression,author_subject_id,updated_at,predecessor_version,amendment_reason) values('${otherCase}',1,'fictional','fictional','synthetic-test',now(),1,'fictional reason');`);}catch{blockedPredecessor=true;}assert.ok(blockedPredecessor);
 console.log('PASS immutable final metadata and same-case reference constraints');
 // Exercise a page boundary via the production lifecycle, not fabricated history rows.
 let previousRevision=4;
 for(let number=3;number<=52;number++){
  const begun=await(await status(await req(rad,'POST','/amendments',{reason:'Clearly fictional pagination amendment'},previousRevision),200,'history page setup')).json();assert.ok(begun.revision>previousRevision);
  const finalized=await(await status(await req(rad,'POST','/finalize',{},begun.revision),200,'history page finalize')).json();assert.equal(finalized.versionNumber,number);previousRevision=finalized.revision;
 }
 const page1=await(await req(clinic,'GET','/versions')).json();assert.equal(page1.items.length,50);assert.equal(page1.items[0].versionNumber,52);assert.equal(page1.items.at(-1).versionNumber,3);assert.ok(page1.nextBefore);assert.equal(page1.currentVersion,52);
 const page2=await(await req(clinic,'GET','/versions?before='+encodeURIComponent(page1.nextBefore))).json();assert.deepEqual(page2.items.map(x=>x.versionNumber),[2,1]);assert.equal(page2.nextBefore,null);assert.equal(page2.currentVersion,52);
 assert.equal(new Set([...page1.items,...page2.items].map(x=>x.versionNumber)).size,52);console.log('PASS bounded history continuation reaches every final');
 const revocable=await login('radiologist-a-1');
 await lockedCase(async()=>{
  const pending=req(revocable,'GET');
  await new Promise(resolve=>setTimeout(resolve,200));
  const logout=await revocable.context.request.post(origin+'/auth/logout',{headers:{Origin:origin},form:{__RequestVerificationToken:revocable.csrf,returnUrl:'/'},maxRedirects:0});
  assert.equal(logout.status(),302);
  await status(await pending,401,'revoked session denied after case lock wait');
 });
 const revocableMutation=await login('radiologist-a-1');
 const beforeRevocation=reportSnapshot();
 await lockedCase(async()=>{
  const pending=req(revocableMutation,'POST','/amendments',{reason:'Clearly fictional revoked amendment'},previousRevision);
  await new Promise(resolve=>setTimeout(resolve,200));
  const logout=await revocableMutation.context.request.post(origin+'/auth/logout',{headers:{Origin:origin},form:{__RequestVerificationToken:revocableMutation.csrf,returnUrl:'/'},maxRedirects:0});assert.equal(logout.status(),302);
  await status(await pending,401,'revoked mutation denied after case lock wait');
 });assert.equal(reportSnapshot(),beforeRevocation);
 const beforeMigration=reportSnapshot();sql(readFileSync('deploy/local/postgres/005_basic_reporting.sql','utf8'));sql(readFileSync('deploy/local/postgres/006_report_amendments.sql','utf8'));assert.equal(reportSnapshot(),beforeMigration);console.log('PASS migration rerun preserves finalized and amendment state');
 caseId=randomUUID();
 sql(`insert into cases(case_id,clinic_id,study_uid,state,assigned_radiologist_subject_id,created_by_subject_id,version) values ('${caseId}','clinic-a','2.25.${BigInt('0x'+caseId.replaceAll('-',''))}','assigned','10000000-0000-0000-0000-000000000001','synthetic-report-race',1);`);
 await status(await req(rad,'PUT','',draft,0),200,'save-finalize race setup');
 const competing={findings:'Clearly fictional competing draft',impression:'Clearly fictional competing impression'};
 const mixed=await Promise.all([req(rad,'PUT','',competing,1),req(rad,'POST','/finalize',{},1)]);
 const statuses=mixed.map(r=>r.status());assert.ok((statuses[0]===200&&statuses[1]===412)||(statuses[0]===409&&statuses[1]===200));
 const winner=await(await req(rad,'GET',statuses[0]===200?'/draft':'')).json();assert.equal(winner.findings,statuses[0]===200?competing.findings:draft.findings);assert.equal(winner.revision,statuses[0]===200?2:1);assert.equal(winner.state,statuses[0]===200?'Draft':'Final');
 console.log('PASS save versus finalize race exact winner content');
 const operationalLogs=execFileSync('./scripts/compose-local.sh',['-p',project,'logs','--no-color','api','postgres'],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
 for(const sentinel of [draft.findings,draft.impression,amendment.findings,amendment.impression,amendment.reason])assert.ok(!operationalLogs.includes(sentinel),'fictional report/reason sentinel excluded from operational logs');
 console.log('PASS report and reason sentinels excluded from API/database operational logs');
 console.log('PASS focused reporting API checks (synthetic rows retained)');
} catch (e) { console.error('FAIL focused reporting API checks phase='+phase+' error='+e.name); if(e.name==='AssertionError' && typeof e.expected==='number' && typeof e.actual==='number') console.error('Assertion status expected='+e.expected+' actual='+e.actual); process.exitCode=1; } finally {await Promise.all(sessions.map(s=>s.close()));await browser.close();}
