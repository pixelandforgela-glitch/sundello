import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { handle, prepareInquiry } from './connector.mjs';

const origin = 'https://sun01-preview.example.test';
const endpoint = 'https://sun01-connector.example.test/inquiries';
const upstream = 'https://crm-preview.scaffold.site/api/crm/intake';
const env = {
  SUNDELLO_CRM_MODE:'preview', SUNDELLO_PREVIEW_ORIGIN:origin,
  CRM_INTAKE_URL:upstream, CRM_SOURCE_KEY:'crmk_'+'a'.repeat(24),
  CRM_SOURCE_SECRET:'crms_'+'b'.repeat(43), RATE_LIMITER:{limit:async()=>({success:true})}
};
const id = '11111111-1111-4111-8111-111111111111';
const fields = {name:'Synthetic Tester',email:'TEST@example.test',phone:'',zip:'89109',
  notes:'Synthetic inquiry',collection:'Coastal California',roof:'Flat',layout:'Studio',finishes:'One upgrade',
  shareLink:origin+'/ava/customize/#roof=flat&layout=studio',company:''};
const channels = [
  ['ava-quote','Ava 320 / Quote',fields],
  ['ava-customizer','Ava 320 / Customizer',fields],
  ['outpost-contact','Outpost / Contact',{...fields,collection:'Outpost',notes:'Organization: Example Co\nBeds needed: 24',shareLink:'',roof:'',layout:'24 beds'}],
  ['outpost-planner','Outpost / Site planner',{...fields,collection:'S1',notes:'Site: 120 × 100 ft\nUnits: 8\nBeds: 16',shareLink:origin+'/workforce/outpost/#c=abc123'}]
];
const request = (data, opts={}) => new Request(endpoint,{method:'POST',
  headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...opts.headers},
  body:JSON.stringify(data)});
const fakeId = '22222222-2222-4222-8222-222222222222';
const noCall = ()=>{throw new Error('unexpected outbound call')};
const good = () => Response.json({ok:true,id:fakeId},{status:201});
function browser(page='/ava/customize/', mock=async()=>good()) {
  const calls=[];
  const location = new URL(origin+page);
  const context=vm.createContext({URL,URLSearchParams,TextEncoder,AbortController,crypto:{randomUUID},
    setTimeout,clearTimeout,location,fetch:async(url,init)=>{calls.push({url,init});return mock(url,init);}});
  context.window=context;
  const code=readFileSync(new URL('../sundello-github/dist/assets/sundello-config.js',import.meta.url),'utf8');
  vm.runInContext(code,context);
  context.SUNDELLO_CRM_ENDPOINT=endpoint;
  context.SUNDELLO_CRM_PREVIEW_ORIGIN=origin;
  return {context,calls,lead:context.SundelloLead};
}
const src=(path)=>readFileSync(new URL('../sundello-github/dist/'+path,import.meta.url),'utf8');
const tick=()=>new Promise(r=>setImmediate(r));
for (const [channel,type,payload] of channels) {
  test(channel+' browser helper → connector → Scaffold contract',async()=>{
    const captured=[];
    const b=browser(channel.startsWith('ava')?'/ava/customize/':'/workforce/outpost/',async(url,init)=>{
      assert.equal(url,endpoint);
      assert.equal(init.credentials,'omit');
      assert.equal(init.redirect,'error');
      return handle(new Request(url,{...init,headers:{...init.headers,Origin:origin,'CF-Connecting-IP':'192.0.2.1'}}),env,async(url,init)=>{
        captured.push({url,init}); return good();
      });
    });
    const built=b.lead.body(payload); assert.equal(built.ok,true);
    assert.equal((await b.lead.post(built.body,channel)).ok,true);
    assert.equal(captured.length,1);
    const {url,init}=captured[0]; const body=JSON.parse(init.body);
    assert.equal(url,upstream);assert.equal(init.headers['x-scaffold-source'],env.CRM_SOURCE_KEY);
    assert.equal(init.headers.Authorization,'Bearer '+env.CRM_SOURCE_SECRET);
    assert.ok(/^[0-9a-f-]{36}$/.test(init.headers['Idempotency-Key']));
    assert.equal(init.headers.Origin,undefined);assert.equal(init.redirect,'error');
    assert.equal(body.type,type);assert.equal(body.project_zip,'89109');assert.equal(body.email,'test@example.test');
    assert.ok(body.details.includes(payload.notes));assert.ok(body.details.includes(payload.collection));
    if(payload.shareLink) assert.ok(body.details.includes(payload.shareLink));
    assert.equal(body.referral_consent,false);assert.equal(body.businessId,undefined);
    assert.ok(!JSON.stringify(b.calls).includes(env.CRM_SOURCE_SECRET));
  });
}
test('default config retains legacy Span behavior and no new worker calls',async()=>{
  const b=browser('/ava/',async()=>Response.json({ok:true,leadId:'legacy-lead'}));
  b.context.SUNDELLO_CRM_ENDPOINT='';b.context.SUNDELLO_CRM_PREVIEW_ORIGIN='';
  assert.equal((await b.lead.post(b.lead.body(fields).body,'ava-quote')).ok,true);
  assert.ok(b.calls[0].url.startsWith('https://span.scaffold.site/api/widget/intake?'));
  assert.equal(JSON.parse(b.calls[0].init.body).channel,undefined);
});
test('production or wrong preview origin fails closed without Span fallback',async()=>{
  const b=browser();b.context.location=new URL('https://sundello.com/ava/');
  b.context.SUNDELLO_CRM_PREVIEW_ORIGIN='https://sundello.com';
  assert.equal((await b.lead.post(fields,'ava-quote')).ok,false);assert.equal(b.calls.length,0);
  b.context.location=new URL(origin+'/ava/');b.context.SUNDELLO_CRM_PREVIEW_ORIGIN='https://wrong.example.test';
  assert.equal((await b.lead.post(fields,'ava-quote')).ok,false);assert.equal(b.calls.length,0);
});
test('uncertain reply retries with same UUID; concurrent same submission sends once; edited fields get new UUID',async()=>{
  let count=0; const b=browser('/ava/',async()=>++count===1?Response.json({ok:false},{status:503}):good());
  const p=b.lead.body(fields).body;
  const a=b.lead.post(p,'ava-quote'), c=b.lead.post(p,'ava-quote');
  assert.equal(a,c);assert.equal((await a).ok,false);
  const first=JSON.parse(b.calls[0].init.body).submissionId;
  assert.equal((await b.lead.post(p,'ava-quote')).ok,true);
  assert.equal(JSON.parse(b.calls[1].init.body).submissionId,first);
  await b.lead.post({...p,notes:'different'},'ava-quote');
  assert.notEqual(JSON.parse(b.calls[2].init.body).submissionId,first);
});
test('preview strips URL query parameters and never truncates configuration hash',()=>{
  const b=browser('/ava/customize/');
  const link=origin+'/ava/customize/?email=private@example.test#picks='+ 'a'.repeat(650);
  const built=b.lead.body({...fields,shareLink:link});
  assert.equal(built.ok,true);assert.ok(built.body.shareLink.endsWith('a'.repeat(650)));
  assert.ok(!built.body.shareLink.includes('private'));
  assert.equal(b.lead.body({...fields,shareLink:origin+'/ava/customize/#'+ 'a'.repeat(1300)}).ok,false);
});
test('legacy chat skipped only for CRM preview mode',()=>{
  const b=browser();let inserted=0; b.context.document={createElement:()=>({setAttribute(){}}),head:{appendChild(){inserted++}}};
  vm.runInContext(src('assets/sundello-span.js'),b.context);assert.equal(inserted,0);
  b.context.SUNDELLO_CRM_ENDPOINT='';b.context.SUNDELLO_CRM_PREVIEW_ORIGIN='';
  vm.runInContext(src('assets/sundello-span.js'),b.context);assert.equal(inserted,1);
});

const envelope={channel:'ava-quote',submissionId:id,payload:fields};
test('CORS allows exactly configured preview and expected preflight',async()=>{
  const r=await handle(new Request(endpoint,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}}),env,noCall);
  assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),origin);
  const s=await handle(request(envelope,{headers:{Origin:'https://bad.example.test'}}),env,noCall);
  assert.equal(s.status,403);assert.equal(s.headers.get('access-control-allow-origin'),null);
});
test('fails closed for production upstream, production site, missing credential or rate limiter',async()=>{
  for(const overrides of [{CRM_INTAKE_URL:'https://app.scaffold.site/api/crm/intake'},{SUNDELLO_PREVIEW_ORIGIN:'https://sundello.com'},{SUNDELLO_PREVIEW_ORIGIN:'https://sundello.pages.dev'},{CRM_SOURCE_SECRET:''},{RATE_LIMITER:null},{SUNDELLO_CRM_MODE:''}]) {
    assert.equal((await handle(request(envelope),{...env,...overrides},noCall)).status,503);
  }
});
test('blocks rate limit and missing IP before forwarding',async()=>{
  assert.equal((await handle(request(envelope),{...env,RATE_LIMITER:{limit:async()=>({success:false})}},noCall)).status,429);
  assert.equal((await handle(request(envelope,{headers:{'CF-Connecting-IP':''}}),env,noCall)).status,403);
});
test('rejects tenant injection, arbitrary channel, invalid contacts, forged share links',async()=>{
  for(const d of [{...envelope,businessId:'other'},{...envelope,channel:'__proto__'},{...envelope,submissionId:'bad'},
    {...envelope,payload:{...fields,businessId:'other'}},{...envelope,payload:{...fields,email:'bad'}},
    {...envelope,payload:{...fields,email:'',phone:'123----'}},{...envelope,payload:{...fields,shareLink:'https://bad.example.test/ava/customize/'}},
    {...envelope,payload:{...fields,shareLink:origin+'/ava/customize/?x=1'}}]) {
    assert.equal((await handle(request(d),env,noCall)).status,400);
  }
});
test('valid phone-only lead works; organization is preserved via notes, not honeypot',()=>{
  const d=prepareInquiry({...envelope,payload:{...fields,email:'',phone:'702-555-0100',notes:'Organization: Example'}},origin);
  assert.equal(d.ok,true);assert.equal(d.body.phone,'702-555-0100');assert.ok(d.body.details.includes('Organization: Example'));
});
test('spam is acknowledged without forwarding',async()=>{
  const r=await handle(request({...envelope,payload:{...fields,company:'spam'}}),env,noCall);
  assert.equal(r.status,202);assert.deepEqual(await r.json(),{ok:true});
});
test('oversize streaming body, wrong content type, malformed JSON and excessive mapped details fail',async()=>{
  const huge=await handle(request({...envelope,payload:{...fields,notes:'é'.repeat(5000)}}),env,noCall);assert.equal(huge.status,413);
  assert.equal((await handle(request(envelope,{headers:{'Content-Type':'text/plain'}}),env,noCall)).status,415);
  assert.equal((await handle(new Request(endpoint,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:'{'}),env,noCall)).status,400);
  const long=await handle(request({...envelope,payload:{...fields,notes:'x'.repeat(2000)}}),env,noCall);assert.equal(long.status,422);
});
test('upstream 201 and duplicate 200 return no CRM identifiers; unexpected success is not acknowledged',async()=>{
  for(const status of [201,200]){
    const r=await handle(request(envelope),env,async()=>Response.json({ok:true,id:fakeId,secret:'private'},{status}));
    assert.equal(r.status,status);assert.deepEqual(await r.json(),{ok:true});assert.equal(r.headers.get('cache-control'),'no-store');
  }
  for(const bad of [()=>Response.json({ok:true},{status:201}),()=>Response.json({error:'private'},{status:401}),()=>{throw Error('private')}]) {
    const r=await handle(request(envelope),env,bad);assert.equal(r.status,503);assert.deepEqual(await r.json(),{ok:false,error:'unavailable'});
  }
});
test('upstream rate limit is surfaced, no legacy forwarding',async()=>{
 const r=await handle(request(envelope),env,async()=>Response.json({error:'rate_limited'},{status:429}));
 assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'3600');
});

// Run the actual form submission logic without rendering the page or making network calls.
function element(){return {dataset:{},disabled:false,innerHTML:'',textContent:'',value:'',addEventListener(name,fn){this[name]=fn},setAttribute(){},focus(){},querySelector(){return element()}}}
function fakeForm(fields) {
 const f=element(), btn=element(); f.elements=Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,{...element(),value}]));
 f.querySelector=(sel)=>sel==='[type="submit"]'?btn:element(); return f;
}
const formValues={name:'Synthetic Tester',email:'test@example.test',phone:'',zip:'89109',notes:'Synthetic form submit',company:'',org:'Test Org',beds:'24'};
const FakeFormData=class{constructor(f){this.f=f}get(k){return this.f.elements[k]?.value}};
const catalog={roofs:[{id:'flat',name:'Flat'}],layouts:[{id:'studio',name:'Studio'}],collections:[{id:'coastal',name:'Coastal'}],finishes:{coastal:[]},sharedFinishes:[]};
test('Ava quote real submit handler routes configuration',async()=>{
 const b=browser('/ava/',async()=>good()), form=fakeForm(formValues), status=element(), copy=element();
 b.context.document={getElementById:id=>id==='origin-quote'?form:id==='origin-copy'?copy:status};
 b.context.FormData=FakeFormData; b.context.localStorage={getItem:()=>JSON.stringify({roof:'flat',layout:'studio',collection:'coastal',picks:{}})};
 const realFetch=b.context.fetch;b.context.fetch=(u,i)=>u==='/ava/customize/data.json'?Promise.resolve(Response.json(catalog)):realFetch(u,i);
 vm.runInContext(src('origin-contact.js'),b.context);form.submit({preventDefault(){}});
 await tick();await tick();
 assert.match(form.innerHTML,/Thanks/);
 const p=JSON.parse(b.calls[0].init.body);assert.equal(p.channel,'ava-quote');assert.equal(p.payload.collection,'Coastal');
 assert.match(p.payload.shareLink,/#roof=flat/);
});
test('Ava customizer real submit function routes and keeps selection fragment',async()=>{
 const b=browser('/ava/customize/'), form=fakeForm(formValues);
 const file=src('ava/customize/customize.js');
 // Extract the actual submit and lead-input functions plus their helpers, not a reimplemented payload.
 const core=file.slice(file.indexOf('  function upgradeCount()'),file.indexOf('  function submitQuote(form)'));
 b.context.fixture=form;b.context.state={picks:{}};b.context.collection=()=>({name:'Coastal'});b.context.roof=()=>({name:'Flat'});b.context.layout=()=>({name:'Studio'});
 b.context.finishGroups=()=>[];b.context.writeHash=()=>{b.context.location.hash='roof=flat&layout=studio';};b.context.setStatus=()=>{};
 vm.runInContext(core+'\nsubmitToSpan(fixture,'+JSON.stringify(formValues)+');',b.context);
 await tick();assert.match(form.innerHTML,/Thanks/);
 const p=JSON.parse(b.calls[0].init.body);assert.equal(p.channel,'ava-customizer');assert.match(p.payload.shareLink,/#roof=flat/);
});
test('Outpost contact real submit handler preserves organization and beds',async()=>{
 const b=browser('/workforce/outpost/'), form=fakeForm(formValues), status=element(), send=element();
 b.context.document={getElementById:id=>({'outpost-contact':form,'op-status':status,'op-send':send}[id]||null),currentScript:{src:origin+'/workforce/outpost/outpost-page.js'}};
 vm.runInContext(src('workforce/outpost/outpost-page.js'),b.context);form.submit({preventDefault(){}});
 await tick();assert.match(form.innerHTML,/Thanks/);const p=JSON.parse(b.calls[0].init.body);
 assert.equal(p.channel,'outpost-contact');assert.match(p.payload.notes,/Organization: Test Org/);assert.match(p.payload.notes,/Beds needed: 24/);
});
test('Outpost planner real inquiry and submit functions preserve layout and project summary',async()=>{
 const b=browser('/workforce/outpost/'), button=element(), msg=element();
 const file=src('workforce/outpost/builder/build.js');
 const core=file.slice(file.indexOf('function inquiry()'),file.indexOf('/* ------------------------------------------------------------------ boot */'));
 b.context.fit={totals:{byProduct:{S1:4},units:4,beds:8,podsSB8C:4,podsSB12A:0,panels:32,piles:12}};
 b.context.st={contact:{...formValues},addr:{zip:'89109'},site:{gap:6,lane:20},pkg:'B',clad:'c',trim:'t',interior:'i'};
 b.context.P={S1:{name:'S1'}};b.context.O={package:[],cladding:[],trim:[],interior:[]};b.context.nm=(arr,id)=>id;
 b.context.layoutName=()=> 'Courtyard';b.context.reviewLines=()=>[['Beds','8'],['Site','120 × 100 ft']];
 b.context.share=()=> 'abc123';b.context.$=(sel)=>sel==='#sb-submit'?button:sel==='#sb-hp'?null:sel==='.sb-hp'?{value:''}:msg;
 await vm.runInContext(core+'\nsubmit()',b.context);
 assert.match(msg.textContent,/Thanks/);const p=JSON.parse(b.calls[0].init.body);
 assert.equal(p.channel,'outpost-planner');assert.match(p.payload.notes,/Beds: 8/);
 assert.match(p.payload.notes,/Pods: 4 SB-8C/);assert.match(p.payload.shareLink,/#c=abc123/);
});
test('partially configured CRM mode does not fall through to legacy Span',async()=>{
 const b=browser('/ava/');b.context.SUNDELLO_CRM_ENDPOINT='';
 assert.equal(b.lead.previewRequested(),true);assert.equal((await b.lead.post(fields,'ava-quote')).ok,false);assert.equal(b.calls.length,0);
});
test('browser reuses the UUID after a too-long response and recognizes the error',async()=>{
 const b=browser('/ava/',async()=>Response.json({ok:false,error:'too_long'},{status:422}));
 const p=b.lead.body(fields).body;assert.equal((await b.lead.post(p,'ava-quote')).error,'too_long');
 assert.equal((await b.lead.post(p,'ava-quote')).error,'too_long');
 assert.equal(JSON.parse(b.calls[0].init.body).submissionId,JSON.parse(b.calls[1].init.body).submissionId);
});
