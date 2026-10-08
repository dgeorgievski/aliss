// Focused live recovery journey. All data/profiles remain in a supplied private directory.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync,statSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createProxy} from '../../scripts/recovery-proxy.mjs';
process.umask(0o077);
const [mode,control,envFile,dependencies]=process.argv.slice(2);
assert.ok(['populate','verify','source-check'].includes(mode));
assert.equal(statSync(control).mode&0o777,0o700);
const require=createRequire(resolve(dependencies,'package.json'));
const {chromium}=require('playwright');
const port=mode==='verify'?18091:18090;
const role=port===18090?'source':'target';
const {readdirSync}=require('node:fs');
const registration=readdirSync(control).filter(name=>new RegExp(`^aliss33-${role}-[a-z0-9]{8}\\.json$`).test(name));
assert.equal(registration.length,1);
execFileSync('python3',['scripts/recover-local.py','inspect','--control',control,'--project',registration[0].slice(0,-5),'--env-file',envFile],{stdio:['ignore','pipe','pipe']});
const proxy=createProxy(port);await new Promise((r,j)=>{proxy.once('error',j);proxy.listen(port+2,'127.0.0.1',r);});
const env=Object.fromEntries(readFileSync(envFile,'utf8').split('\n').filter(x=>x&&!x.startsWith('#')&&x.includes('=')).map(x=>{const i=x.indexOf('=');return[x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const profile=resolve(control,mode+'-chrome');mkdirSync(profile,{recursive:true,mode:0o700});
const browser=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,proxy:{server:`http://127.0.0.1:${port+2}`,bypass:'<-loopback>'},args:['--disable-background-networking'],viewport:{width:1280,height:900}});
let phase='bootstrap';
const origin='http://127.0.0.1:8080';
let page;
async function login(user){
 phase='login';await browser.clearCookies();page=await browser.newPage();
 await page.goto(origin);await page.getByRole('button',{name:'Sign in with Keycloak'}).click();
 await page.locator('#username').fill(user);await page.locator('#password').fill(env.ALISS_DEMO_PASSWORD);await page.locator('#kc-login').click();
 await page.waitForURL(u=>u.origin===origin&&!u.pathname.includes('signin-oidc'));await page.waitForLoadState('networkidle');
 assert.equal((await call('/auth/session')).body.authenticated,true);
}
async function call(path,method='GET',body,revision){
 return page.evaluate(async ({path,method,body,revision})=>{
  const session=await (await fetch('/auth/session')).json();
  const headers={'Content-Type':'application/json','X-CSRF-TOKEN':session.antiforgeryToken};
  if(revision!==undefined)headers['If-Match']=`"${revision}"`;
  const r=await fetch(path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const text=await r.text();let parsed;try{parsed=JSON.parse(text)}catch{parsed=null}
  return {status:r.status,body:parsed};
 },{path,method,body,revision});
}
function success(r,status=200){assert.equal(r.status,status);return r.body;}
const evidencePath=resolve(control,'browser-case.json');
try{
 let record;
 if(mode==='populate'){
  if(!existsSync(evidencePath)){
  await login('clinic-user-a');phase='synthetic-upload';
  await page.getByRole('link',{name:'Upload study',exact:true}).click();
  await page.getByLabel('DICOM files',{exact:true}).setInputFiles([1,2].map(i=>resolve(control,`synthetic/phantom-1-${i}.dcm`)));
  const completed=page.waitForResponse(r=>/\/bff\/uploads\/[^/]+\/files$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST',{timeout:130000});
  await page.getByRole('button',{name:'Upload selected files',exact:true}).click();
  const response=await completed;assert.equal(response.status(),200);const upload=await response.json();assert.equal(upload.status,'ready');
  phase='case-create';const created=page.waitForResponse(r=>new URL(r.url()).pathname==='/bff/cases'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Create case',exact:true}).click();
  const cr=await created;assert.equal(cr.status(),201);const body=await cr.json();
  const caseId=body.caseId;assert.match(caseId,/^[0-9a-f-]{36}$/);
  record={caseId,uploadId:upload.uploadId};
  writeFileSync(evidencePath,JSON.stringify(record),{mode:0o600});
  }else{record=JSON.parse(readFileSync(evidencePath,'utf8'));assert.ok(!record.final);}
  const {caseId}=record;
  await login('dispatcher-a');phase='assignment';
  const awaiting=success(await call('/bff/cases'));
  if(awaiting.items.some(item=>item.caseId===caseId))success(await call(`/bff/cases/${caseId}/assignment`,'PUT',{radiologistSubjectId:'10000000-0000-0000-0000-000000000001'},1),204);
  await login('radiologist-a-1');phase='report-versions';
  const report=`/bff/cases/${caseId}/report`;
  let draft=success(await call(report,'PUT',{findings:'FICTIONAL recovery first findings.',impression:'FICTIONAL synthetic phantom only.'},0));
  let final=success(await call(report+'/finalize','POST',{},draft.revision));
  draft=success(await call(report+'/amendments','POST',{reason:'FICTIONAL correction.'},final.revision));
  draft=success(await call(report,'PUT',{findings:'FICTIONAL recovery second findings.',impression:'FICTIONAL amended phantom only.'},draft.revision));
  final=success(await call(report+'/finalize','POST',{},draft.revision));
  draft=success(await call(report+'/amendments','POST',{reason:'FICTIONAL pending review.'},final.revision));
  draft=success(await call(report,'PUT',{findings:'FICTIONAL saved pending draft.',impression:'FICTIONAL unsent amendment.'},draft.revision));
  record.final=final;record.draft=draft;record.images=success(await call(`/bff/cases/${caseId}/images`));
  const meta=success(await call(`/bff/cases/${caseId}/dicom-web/studies/${record.images.studyUid}/metadata`));
  record.metadataPath=`/bff/cases/${caseId}/dicom-web/studies/${record.images.studyUid}/metadata`;
  record.framePath=`/bff/cases/${caseId}/dicom-web/studies/${record.images.studyUid}/series/${meta[0]['0020000E'].Value[0]}/instances/${meta[0]['00080018'].Value[0]}/frames/1`;
  writeFileSync(evidencePath,JSON.stringify(record),{mode:0o600});
  console.log('PASS source browser upload, assignment, two finals and saved amendment draft');
 }else{
  record=JSON.parse(readFileSync(evidencePath,'utf8'));
  await login('radiologist-a-1');phase='restored-report';
  const report=`/bff/cases/${record.caseId}/report`;
  if(mode==='source-check'){
   const meta=success(await call(`/bff/cases/${record.caseId}/dicom-web/studies/${record.images.studyUid}/metadata`));
   record.metadataPath=`/bff/cases/${record.caseId}/dicom-web/studies/${record.images.studyUid}/metadata`;
   record.framePath=`/bff/cases/${record.caseId}/dicom-web/studies/${record.images.studyUid}/series/${meta[0]['0020000E'].Value[0]}/instances/${meta[0]['00080018'].Value[0]}/frames/1`;
   writeFileSync(evidencePath,JSON.stringify(record),{mode:0o600});
  }
  assert.equal(success(await call(report+'/versions/2')).findings,record.final.findings);
  assert.equal(success(await call(report+'/versions/2')).contentSha256,record.final.contentSha256);
  assert.deepEqual(success(await call(report+'/draft')),record.draft);
  phase='restored-image';await page.goto(origin+`/cases/${record.caseId}`);
  await page.getByRole('link',{name:'Open images'}).click();
  const canvas=page.frameLocator('iframe').locator('canvas').first();await canvas.waitFor({timeout:45000});
  let range=0;
  for(let i=0;i<30&&range<=100;i++){
   range=await canvas.evaluate(source=>{const c=document.createElement('canvas');c.width=source.width;c.height=source.height;const ctx=c.getContext('2d');ctx.drawImage(source,0,0);const p=ctx.getImageData(0,0,c.width,c.height).data;let min=255,max=0;for(let j=0;j<p.length;j+=4){min=Math.min(min,p[j]);max=Math.max(max,p[j]);}return max-min;});
   if(range<=100)await page.waitForTimeout(500);
  }
  assert.ok(range>100);console.log('PASS restored OHIF renders synthetic pixels; finals and saved draft preserved');
  for(const user of ['radiologist-a-2','radiologist-b-1','clinic-user-b']){
   await login(user);phase='restored-denials';
   for(const path of [record.metadataPath,record.framePath].filter(Boolean))assert.ok([403,404].includes((await call(path)).status));
   for(const suffix of ['/report','/report/draft','/report/versions','/images'])assert.ok([403,404].includes((await call(`/bff/cases/${record.caseId}`+suffix)).status));
  }
  await login('clinic-user-a');phase='clinic-final';
  assert.equal(success(await call(report+'/versions/2')).findings,record.final.findings);
  assert.equal((await call(report+'/draft')).status,403);
  await page.goto(origin+`/cases/${record.caseId}/report`);await page.getByRole('heading',{name:'Finalized report'}).waitFor();
  await login('clinic-user-a-2');phase='upload-creator-denial';
  assert.equal((await call(`/bff/uploads/${record.uploadId}`)).status,404);
  console.log('PASS restored role and creator denials; originating clinic final access and draft exclusion');
 }
}catch{console.error('FAIL recovery-browser phase='+phase);process.exitCode=1;}
finally{await browser.close();await new Promise(r=>proxy.close(r));}
