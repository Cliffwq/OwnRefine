import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture} from './fixture-db.mjs';
import {presetTexArchive} from '../src/tex-package-presets.mjs';
const packs={xcolor:'1a50aaa6a606809b557069d24673dd77619f4442a8476edac29c57ab53e51611',booktabs:'fd9825b931cdc00912fefbe2f68a26a6462c64885f26ebc6426e93d0bbc9524a',caption:'541ef8c11c1eda6ce3383097dc848edcae2ac2d6b2d45f2e38895a9707e893f8'};
const prefix='/engine/packages/api/texlive/',fetchRaw=globalThis.fetch;
const unpack=async r=>Buffer.from((await r.json()).bytes,'base64');
const sha=b=>createHash('sha256').update(b).digest('hex');
test('pinned presets, authenticated same-origin bytes, no external download',async t=>{
 const f=await fixture(t);
 for(const [name,digest] of Object.entries(packs)){
  assert.equal(sha(presetTexArchive(name)),digest);
  const r=await f.req(prefix+name);
  assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/private.*immutable/);
  assert.equal(sha(await unpack(r)),digest);
 }
 assert.equal((await f.req(prefix+'xcolor',{as:'anonymous'})).status,403);
 assert.equal((await f.req(prefix+'xcolor?tlYear=2025')).status,404);
 assert.equal((await f.req(prefix+'xcolor?url=https://example.org')).status,404);
 assert.equal((await f.req('/engine/packages/api/fetch/xcolor')).status,404);
 assert.equal((await f.req(prefix+'xcolor',{method:'POST'})).status,405);
 assert.equal(f.events.length,0);
});
test('missing archives fetch fixed year once, persist across requests, never replace first bytes',async t=>{
 const f=await fixture(t);let calls=0;
 const original=presetTexArchive('xcolor'),other=presetTexArchive('booktabs');
 globalThis.fetch=async (url,opts)=>{
  if(typeof url==='string'&&url.startsWith('https://packages.siglum.org/')){
   calls++;assert.match(url,/^https:\/\/packages\.siglum\.org\/api\/texlive\/synthetic\?tlYear=2026$/);
   assert.equal(opts.redirect,'error');return new Response(calls===1?original:other);
  }return fetchRaw(url,opts);
 };
 t.after(()=>{globalThis.fetch=fetchRaw});
 const results=await Promise.all([f.req(prefix+'synthetic'),f.req(prefix+'synthetic')]);
 for(const r of results){assert.equal(r.status,200);assert.equal(sha(await unpack(r)),sha(original))}
 const before=calls;const warm=await f.req(prefix+'synthetic?tlYear=2026');
 assert.equal(sha(await unpack(warm)),sha(original));assert.equal(calls,before);
 const keys=[...f.store.keys()];assert.equal(keys.length,1);assert.match(keys[0],/^runtime\/package-cache\/tl2026-/);
});
test('failed and non-XZ upstream never poison the persistent cache',async t=>{
 const f=await fixture(t);let calls=0;
 globalThis.fetch=async (url,opts)=>typeof url==='string'&&url.startsWith('https://packages.siglum.org/')
  ?new Response(++calls===1?'bad':presetTexArchive('xcolor')):fetchRaw(url,opts);
 t.after(()=>{globalThis.fetch=fetchRaw});
 assert.equal((await f.req(prefix+'synthetic')).status,502);assert.equal(f.store.size,0);
 assert.equal((await f.req(prefix+'synthetic')).status,200);assert.equal(f.store.size,1);
});
test('owner browser fallback pins archive and rejects cross-origin writes',async t=>{
 const f=await fixture(t),name=prefix+'fallback?tlYear=2026',body=presetTexArchive('xcolor'),headers={'Content-Type':'application/x-xz'};
 assert.equal((await f.req(name,{method:'POST',as:'anonymous',body,headers})).status,403);
 assert.equal((await f.req(name,{method:'POST',body,headers:{...headers,Origin:'https://example.test'}})).status,405);
 assert.equal((await f.req(name,{method:'POST',body:'bad',headers})).status,502);
 const saved=await f.req(name,{method:'POST',body,headers});
 assert.equal(saved.status,200);assert.equal(sha(await unpack(saved)),sha(body));
 const again=await f.req(name,{method:'POST',body:presetTexArchive('caption'),headers});
 assert.equal(sha(await unpack(again)),sha(body));
 assert.equal(sha(await unpack(await f.req(name))),sha(body));
 assert.equal(f.events.length,1);
});
