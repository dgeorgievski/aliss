// Focused report-boundary checks. Only synthetic cases in an explicitly dedicated Compose project.
// Run: COMPOSE_PROJECT_NAME=aliss27-qas-20260925 node tests/security/reporting-api.mjs
import { chromium } from '../../apps/portal-web/node_modules/playwright/index.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import assert from 'node:assert/strict';
const project = process.env.COMPOSE_PROJECT_NAME;
assert.match(project ?? '', /^aliss27-(qas|rehearsal)-[a-z0-9-]+$/);
const origin = 'http://127.0.0.1:8080';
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
const browser = await chromium.launch({channel:'chrome'});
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
 const session = await (await context.request.get(origin+'/auth/session')).json();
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
 return new Promise((resolve,reject)=>{const r=http.request(origin+path(caseId),{method:'PUT',headers:{Cookie:cookies,Origin:origin,'X-CSRF-TOKEN':s.csrf,'If-Match':'"0"','Content-Type':'application/json','Transfer-Encoding':'chunked'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});r.on('error',reject);r.write('{"findings":"');r.write('x'.repeat(140000));r.end('","impression":"x"}');});
}
async function status(response,expected,label){phase=label;if(response.status()!==expected){let code;try{code=(await response.json()).code}catch{}console.error('status-failure '+label+' code='+code);}assert.equal(response.status(),expected,label);console.log(`PASS ${label}`);return response;}
const draft = {findings:'Clearly fictional demo findings <script>fictional</script>',impression:'Clearly fictional demo impression'};
try {
 const rad=await login('radiologist-a-1');
 const clinic=await login('clinic-user-a');
 const dispatcher=await login('dispatcher-a');
 const reassign=()=>dispatcher.context.request.put(origin+`/bff/cases/${caseId}/assignment`,{headers:{Origin:origin,'X-CSRF-TOKEN':dispatcher.csrf,'If-Match':'"1"'},data:{radiologistSubjectId:'10000000-0000-0000-0000-000000000002'}});
 await status(await req(rad,'GET'),200,'assigned absent draft read');
 assert.equal(sql(`select count(*) from case_reports where case_id='${caseId}';`),'0');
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
 for(const data of [{findings:null,impression:'x'},{findings:42,impression:'x'},{findings:'x'.repeat(10001),impression:'x'}]) await status(await req(rad,'PUT','',data,0),400,'invalid fields');
 await status(await req(rad,'PUT','',{findings:'x',impression:'x',padding:'x'.repeat(140000)},0),413,'bounded request body');
 assert.equal(await chunkedOversize(rad),413);console.log('PASS chunked body bounded');
 const first=await Promise.all([req(rad,'PUT','',{findings:'',impression:''},0),req(rad,'PUT','',{findings:'',impression:''},0)]);
 assert.deepEqual(first.map(r=>r.status()).sort(),[200,412]);console.log('PASS concurrent first save serialized');
 await status(await req(rad,'POST','/finalize',{},1),400,'blank final denied');
 const race=await Promise.all([req(rad,'PUT','',draft,1),req(rad,'PUT','',draft,1)]);
 assert.deepEqual(race.map(r=>r.status()).sort(),[200,412]);console.log('PASS same revision concurrent save one winner');
 await status(await req(rad,'POST','/finalize',{},1),412,'stale final denied');
 const saved=await (await req(rad,'GET')).json();assert.equal(saved.revision,2);assert.equal(saved.findings,draft.findings);
 console.log('PASS persisted exact draft');
 sql(`update cases set assigned_radiologist_subject_id='10000000-0000-0000-0000-000000000002' where case_id='${caseId}';`);
 try {await status(await req(rad,'PUT','',draft,2),403,'former assignee denied after current assignment changes');}finally{sql(`update cases set assigned_radiologist_subject_id='10000000-0000-0000-0000-000000000001' where case_id='${caseId}';`);}

 await status(await reassign(),409,'draft reassignment prohibited');
 sql(`create or replace function report_check_fail_audit() returns trigger language plpgsql as $$ begin if new.case_id='${caseId}' and new.action='report.finalized' then raise exception 'synthetic audit unavailable'; end if; return new; end $$; create trigger report_check_fail_audit before insert on report_audit_events for each row execute function report_check_fail_audit();`);
 try {
  await status(await req(rad,'POST','/finalize',{},2),503,'audit failure safely rejected');
  assert.equal(sql(`select state from case_reports where case_id='${caseId}';`),'Draft');
  assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.finalized';`),'0');
  console.log('PASS audit failure atomic rollback');
 } finally {sql('drop trigger report_check_fail_audit on report_audit_events; drop function report_check_fail_audit();');}
 const finalRace=await Promise.all([req(rad,'POST','/finalize',{},2),req(rad,'POST','/finalize',{},2)]);
 assert.deepEqual(finalRace.map(r=>r.status()),[200,200]);
 assert.equal(sql(`select count(*) from report_audit_events where case_id='${caseId}' and action='report.finalized';`),'1');
 const final=await finalRace[0].json();assert.equal(final.state,'Final');assert.equal(final.revision,2);assert.equal(final.findings,draft.findings);assert.ok(final.finalizedAt);assert.equal(final.authorSubjectId,'10000000-0000-0000-0000-000000000001');console.log('PASS repeated finalize exact author time revision');
 await status(await req(rad,'PUT','',draft,2),409,'final immutable API');
 for(const s of deniedSessions){for(const [method,suffix,data] of [['GET','',undefined],['PUT','',draft],['POST','/finalize',{}]]){const denied=await req(s,method,suffix,data,2);assert.ok([401,403,404].includes(denied.status()));assert.ok(!(await denied.text()).includes(draft.findings));}}console.log('PASS finalized direct denial matrix');
 const visible=await (await status(await req(clinic,'GET'),200,'origin clinic final read')).json();assert.equal(visible.findings,draft.findings);
 const list=await clinic.context.request.get(origin+'/bff/cases/mine');await status(list,200,'clinic availability list');const body=await list.json();assert.equal(body.items.find(x=>x.caseId===caseId)?.reportAvailable,true);
 await status(await reassign(),409,'final reassignment prohibited');
 for(const query of ['?limit=0','?limit=501','?cursor=malformed']) await status(await clinic.context.request.get(origin+'/bff/cases/mine'+query),400,'invalid pagination');assert.ok(!JSON.stringify(body).includes(draft.findings));
 let rejected=false;try{sql(`update case_reports set findings='synthetic disallowed edit' where case_id='${caseId}';`);}catch{rejected=true;}assert.ok(rejected);console.log('PASS final database update denied');
 rejected=false;try{sql(`delete from case_reports where case_id='${caseId}';`);}catch{rejected=true;}assert.ok(rejected);console.log('PASS final database delete denied');
 const revocable=await login('radiologist-a-1');
 await lockedCase(async()=>{
  const pending=req(revocable,'GET');
  await new Promise(resolve=>setTimeout(resolve,200));
  const logout=await revocable.context.request.post(origin+'/auth/logout',{headers:{Origin:origin},form:{__RequestVerificationToken:revocable.csrf,returnUrl:'/'},maxRedirects:0});
  assert.equal(logout.status(),302);
  await status(await pending,401,'revoked session denied after case lock wait');
 });
 const snapshot=()=>sql(`select (select count(*) from cases),(select count(*) from audit_events),(select count(*) from case_reports),(select count(*) from report_audit_events),(select md5(findings||impression||state||revision::text) from case_reports where case_id='${caseId}');`);
 const before=snapshot();sql(readFileSync('deploy/local/postgres/005_basic_reporting.sql','utf8'));assert.equal(snapshot(),before);console.log('PASS additive migration rerun preserves populated counts and final content');
 caseId=randomUUID();
 sql(`insert into cases(case_id,clinic_id,study_uid,state,assigned_radiologist_subject_id,created_by_subject_id,version) values ('${caseId}','clinic-a','2.25.${BigInt('0x'+caseId.replaceAll('-',''))}','assigned','10000000-0000-0000-0000-000000000001','synthetic-report-race',1);`);
 await status(await req(rad,'PUT','',draft,0),200,'save-finalize race setup');
 const competing={findings:'Clearly fictional competing draft',impression:'Clearly fictional competing impression'};
 const mixed=await Promise.all([req(rad,'PUT','',competing,1),req(rad,'POST','/finalize',{},1)]);
 const statuses=mixed.map(r=>r.status());assert.ok((statuses[0]===200&&statuses[1]===412)||(statuses[0]===409&&statuses[1]===200));
 const winner=await(await req(rad,'GET')).json();assert.equal(winner.findings,statuses[0]===200?competing.findings:draft.findings);assert.equal(winner.revision,statuses[0]===200?2:1);assert.equal(winner.state,statuses[0]===200?'Draft':'Final');
 console.log('PASS save versus finalize race exact winner content');
 console.log('PASS focused reporting API checks (synthetic rows retained)');
} catch (e) { console.error('FAIL focused reporting API checks phase='+phase+' error='+e.name); if(e.name==='AssertionError' && typeof e.expected==='number' && typeof e.actual==='number') console.error('Assertion status expected='+e.expected+' actual='+e.actual); process.exitCode=1; } finally {await Promise.all(sessions.map(s=>s.close()));await browser.close();}
