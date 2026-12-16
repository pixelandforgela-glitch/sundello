// SUN-01 candidate: standalone preview-only Fetch handler, not a Pages Function.
// No deployment configuration or credentials. The website never receives a CRM secret.
const UPSTREAM = 'https://crm-preview.scaffold.site/api/crm/intake';
const MAX_BYTES = 8000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS = Object.freeze({
  'ava-quote': { type: 'Ava 320 / Quote', path: '/ava/customize/' },
  'ava-customizer': { type: 'Ava 320 / Customizer', path: '/ava/customize/' },
  'outpost-contact': { type: 'Outpost / Contact', path: null },
  'outpost-planner': { type: 'Outpost / Site planner', path: '/workforce/outpost/' },
});
const keys = new Set(['name','email','phone','zip','notes','collection','roof','layout','finishes','shareLink','company']);
const encode = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function value(v, max, required = false) {
  if (v == null) v = '';
  if (typeof v !== 'string' || v.length > max) throw new Error('invalid');
  v = v.trim();
  if (required && !v) throw new Error('invalid');
  return v;
}
function previewOrigin(raw) {
  try {
    const u = new URL(raw);
    if (u.origin !== raw || u.protocol !== 'https:' || u.username || u.password ||
        ['sundello.com','www.sundello.com','sundello.pages.dev','app.scaffold.site'].includes(u.hostname)) return '';
    return u.origin;
  } catch { return ''; }
}
function shareLink(raw, origin, path) {
  const s = value(raw,1200);
  if (!s) return '';
  if (!path) throw new Error('invalid');
  const url = new URL(s);
  if (url.origin !== origin || url.protocol !== 'https:' || url.pathname !== path ||
      url.username || url.password || url.search) throw new Error('invalid');
  return url.href;
}
export function prepareInquiry(data, origin) {
  try {
    if (!object(data) || Object.keys(data).some(k => !['channel','submissionId','payload'].includes(k)) ||
        typeof data.channel !== 'string' || !Object.hasOwn(CHANNELS,data.channel) || typeof data.submissionId !== 'string' ||
        !UUID.test(data.submissionId) || !object(data.payload)) throw new Error('invalid');
    const p = data.payload;
    if (Object.keys(p).some(k => !keys.has(k))) throw new Error('invalid');
    // Match Scaffold's honeypot semantics; never use it as an organization field.
    if (p.company != null && (typeof p.company !== 'string' || p.company.trim())) {
      return { ok: true, spam: true };
    }
    const name = value(p.name,120,true);
    const email = value(p.email,200).toLowerCase();
    const phone = value(p.phone,40);
    const zip = value(p.zip,12,true);
    if ((!email && !phone) || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
        (phone && (!/^[0-9+().\-\s]{7,40}$/.test(phone) || phone.replace(/\D/g,'').length < 7)) ||
        !/^[0-9A-Za-z -]{3,12}$/.test(zip)) throw new Error('invalid');
    const meta = CHANNELS[data.channel];
    const link = shareLink(p.shareLink,origin,meta.path);
    const detail = [meta.type];
    for (const [field,label] of [['collection','Collection'],['roof','Roof'],['layout','Layout'],['finishes','Finishes']]) {
      const v = value(p[field],120);
      if (v) detail.push(label + ': ' + v);
    }
    if (link) detail.push('Configuration: ' + link);
    const notes = value(p.notes,2000);
    if (notes) detail.push('Project notes:\n' + notes);
    const body = { name, email: email || null, phone: phone || null, project_zip: zip,
      type: meta.type, details: detail.join('\n'), referral_consent: false };
    if (body.details.length > 2000 || encode(body) > MAX_BYTES) return { ok: false, error: 'too_long' };
    return { ok: true, spam: false, submissionId: data.submissionId, body };
  } catch { return { ok: false, error: 'invalid' }; }
}
async function readJson(request) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return { error:'invalid', status:415 };
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) return { error:'too_long', status:413 };
  if (!request.body) return { error:'invalid', status:400 };
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let bytes = 0, text = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel().catch(()=>{}); return {error:'too_long',status:413}; }
      text += decoder.decode(value,{stream:true});
    }
    text += decoder.decode();
    return { data:JSON.parse(text) };
  } catch { await reader.cancel().catch(()=>{}); return {error:'invalid',status:400}; }
  finally { reader.releaseLock(); }
}
function reply(status, body, origin = '', extra = {}) {
  const headers = { 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex', Vary:'Origin', ...extra };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return body === null ? new Response(null,{status,headers}) : Response.json(body,{status,headers});
}
/** The injected transport is for offline test fixtures; deployed code uses fetch. */
export async function handle(request, env, transport = fetch) {
  const origin = previewOrigin(env?.SUNDELLO_PREVIEW_ORIGIN);
  if (env?.SUNDELLO_CRM_MODE !== 'preview' || !origin ||
      env?.CRM_INTAKE_URL !== UPSTREAM ||
      !/^crmk_[0-9a-f]{24}$/.test(env?.CRM_SOURCE_KEY ?? '') ||
      !/^crms_[A-Za-z0-9_-]{43}$/.test(env?.CRM_SOURCE_SECRET ?? '') ||
      typeof env?.RATE_LIMITER?.limit !== 'function') {
    return reply(503,{ok:false,error:'unavailable'});
  }
  const target = new URL(request.url);
  if (target.pathname !== '/inquiries' || target.search) return reply(404,{ok:false,error:'not_found'});
  if (request.headers.get('origin') !== origin) return reply(403,{ok:false,error:'forbidden'});
  if (request.method === 'OPTIONS') {
    const requested = request.headers.get('access-control-request-headers')?.trim().toLowerCase();
    if (request.headers.get('access-control-request-method') !== 'POST' || requested !== 'content-type') {
      return reply(403,{ok:false,error:'forbidden'},origin);
    }
    return reply(204,null,origin,{'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'});
  }
  if (request.method !== 'POST') return reply(405,{ok:false,error:'method'},origin,{Allow:'POST, OPTIONS'});
  // In a Cloudflare Worker this is the edge-provided address. CORS alone is not authentication.
  // Require the edge rate-limit binding; do not log, persist or forward the address.
  const ip = request.headers.get('cf-connecting-ip');
  if (!ip || ip.length > 64 || !/^[0-9a-f:.]+$/i.test(ip)) return reply(403,{ok:false,error:'forbidden'},origin);
  try {
    const result = await env.RATE_LIMITER.limit({key:ip});
    if (result?.success !== true) return reply(429,{ok:false,error:'rate_limited'},origin,{'Retry-After':'60'});
  } catch { return reply(503,{ok:false,error:'unavailable'},origin); }
  const parsed = await readJson(request);
  if (parsed.error) return reply(parsed.status,{ok:false,error:parsed.error},origin);
  const inquiry = prepareInquiry(parsed.data,origin);
  if (!inquiry.ok) return reply(inquiry.error === 'too_long' ? 422 : 400,{ok:false,error:inquiry.error},origin);
  if (inquiry.spam) return reply(202,{ok:true},origin);
  try {
    // Fixed preview endpoint. No browser Origin, credentials, tenant ID, IP or cookies forwarded.
    const res = await transport(UPSTREAM,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json','x-scaffold-source':env.CRM_SOURCE_KEY,
        Authorization:'Bearer '+env.CRM_SOURCE_SECRET,'Idempotency-Key':inquiry.submissionId},
      body:JSON.stringify(inquiry.body)
    });
    if (res.status === 429) return reply(429,{ok:false,error:'rate_limited'},origin,{'Retry-After':'3600'});
    if (![200,201,202].includes(res.status)) return reply(503,{ok:false,error:'unavailable'},origin);
    const data = await res.json();
    if (data?.ok !== true || (res.status !== 202 && (typeof data.id !== 'string' || !UUID.test(data.id)))) {
      return reply(503,{ok:false,error:'unavailable'},origin);
    }
    // Do not expose CRM IDs, credentials, tenant IDs or upstream error bodies.
    return reply(res.status,{ok:true},origin);
  } catch { return reply(503,{ok:false,error:'unavailable'},origin); }
}
export default { fetch: (request,env) => handle(request,env) };
