// Optional offline integration check against a local checkout of the reviewed
// Scaffold commit. Does not import the database store or contact any service.
// SCAFFOLD_CRM_SRC=/absolute/path/to/packages/crm/src node --test sun-01/scaffold-contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { handle } from './connector.mjs';

const contract = process.env.SCAFFOLD_CRM_SRC;
const origin = 'https://sun01-preview.example.test';
const endpoint = 'https://sun01-connector.example.test/inquiries';
const env = { SUNDELLO_CRM_MODE:'preview', SUNDELLO_PREVIEW_ORIGIN:origin,
  CRM_INTAKE_URL:'https://crm-preview.scaffold.site/api/crm/intake',
  CRM_SOURCE_KEY:'crmk_'+'a'.repeat(24), CRM_SOURCE_SECRET:'crms_'+'b'.repeat(43),
  RATE_LIMITER:{limit:async()=>({success:true})} };
const types = [
 ['ava-quote','/ava/customize/','Ava 320 / Quote'],
 ['ava-customizer','/ava/customize/','Ava 320 / Customizer'],
 ['outpost-contact','','Outpost / Contact'],
 ['outpost-planner','/workforce/outpost/','Outpost / Site planner']
];
for (const [i,[channel,path,type]] of types.entries()) {
  test(channel+' actual Scaffold HTTP and validation contract; idempotent duplicate',{skip:!contract},async()=>{
    const {intakeHttp} = await import(pathToFileURL(resolve(contract,'http.ts')).href);
    const {parseInquiry} = await import(pathToFileURL(resolve(contract,'validation.ts')).href);
    const saved = new Map();
    const submissionId = '11111111-1111-4111-8111-11111111111'+i;
    const payload = {name:'Synthetic QA',email:'qa@example.test',phone:'',zip:'89109',
      notes:'Synthetic only',company:'',collection:'Demo',roof:'Flat',layout:'Studio',
      finishes:'Selected',shareLink:path?origin+path:''};
    const transport=(url,init)=>intakeHttp(new Request(url,init),async input=>{
      assert.equal(input.keyId,env.CRM_SOURCE_KEY);assert.equal(input.secret,env.CRM_SOURCE_SECRET);
      const parsed=parseInquiry(input.body);assert.equal(parsed.ok,true);assert.equal(parsed.spam,false);
      assert.equal(parsed.value.projectType,type);assert.equal(parsed.value.projectZip,'89109');
      const duplicate=saved.has(input.submissionId);saved.set(input.submissionId,parsed.value);
      return {ok:true,id:'22222222-2222-4222-8222-222222222222',duplicate};
    });
    const send=()=>handle(new Request(endpoint,{method:'POST',headers:{Origin:origin,
      'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},
      body:JSON.stringify({channel,submissionId,payload})}),env,transport);
    assert.equal((await send()).status,201);assert.equal((await send()).status,200);
    assert.equal(saved.size,1);
  });
}
