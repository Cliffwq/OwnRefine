import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';
const pdf=s=>'%PDF-1.4\n'+s+'\n%%EOF\n';
async function expect(request,code=200){
 const r=await request;const raw=await r.text();
 assert.equal(r.status,code,raw);
 assert.equal(r.headers.get('content-disposition'),null);
 assert.match(r.headers.get('content-type'),/^application\/json/);
 assert.match(r.headers.get('cache-control'),/private.*no-store/);
 return JSON.parse(raw);
}
async function seed(f,title='Synthetic',withDoc=true){
 const {project}=await expect(f.json('/api/projects',{title}),201),p='/api/projects/'+project.id;
 if(!withDoc)return {p};
 const put=path=>expect(f.req(p+'/file?path='+encodeURIComponent(path),{method:'PUT',body:'synthetic source',headers:{'If-None-Match':'*'}}));
 await put('main.tex');const {sourceVersion}=await put('nested/título.tex');
 await expect(f.req(p,{method:'PATCH',body:JSON.stringify({main:'main.tex'})}));
 async function compile(path){
  const fd=new FormData();fd.set('meta',JSON.stringify({pages:[[612,792]],path,sourceVersion,diff:[],toc:[]}));
  fd.set('pdf',new Blob([pdf(path)]),'synthetic.pdf');
  return (await expect(f.req(p+'/proof',{method:'POST',body:fd}),201)).proof;
 }
 const main=await compile('main.tex'),nested=await compile('nested/título.tex');
 const view={path:'nested/título.tex',page:3,x:0,y:15,zoom:'fit',ts:Date.now()};
 await expect(f.req(p+'/view',{method:'PATCH',body:JSON.stringify(view)}));
 return {p,main,nested,view,project};
}
test('opening delivers one synchronized, private JSON response with the exact saved proof selected',async t=>{
 const f=await fixture(t),a=await seed(f),before=f.snapshot(a.project.id),writes=f.events.length;
 const nested='nested/título.tex',p=a.p+'/open?path='+encodeURIComponent(nested);
 const old=await expect(f.req(a.p+'?path='+encodeURIComponent(nested)));
 const start=f.transactions.length;
 const d=await expect(f.req(p));
 assert.deepEqual(f.transactions.slice(start).map(o=>[o.method,o.status]),[['GET',200]]);
 assert.deepEqual({project:d.project,files:d.files,proofs:d.proofs,view:d.view},old);
 assert.equal(d.canCompile,false);assert.equal(d.initialProof.id,a.nested.id);
 assert.equal(d.initialProof.path,nested);assert.equal(d.initialProof.sourceVersion,a.nested.sourceVersion);
 assert.equal(Buffer.from(d.bytes,'base64').toString(),pdf(nested));
 const meta=await expect(f.req(a.p+'/proof/'+a.nested.id+'.json'));
 assert.deepEqual(d.initialProof,meta);
 const main=await expect(f.req(a.p+'/open'));assert.equal(main.initialProof.id,a.main.id);assert.equal(main.view,null);
 const fallback=await expect(f.req(a.p+'/open?path=gone.tex'));assert.equal(fallback.initialProof.id,a.main.id);
 assert.deepEqual(f.snapshot(a.project.id),before);assert.equal(f.events.length,writes);
 await expect(f.req(p,{as:'other'}),403);await expect(f.req(p,{as:'none'}),403);
 await expect(f.req(p.replace('/api','/internal/import'),{as:'key'}),403);
 await expect(f.req('/api/projects/'+crypto.randomUUID()+'/open'),404);
 await expect(f.req(a.p+'/open?path=../chapter.tex'),400);
});
test('empty projects, missing/corrupt proof pair, and irregular PDF stream chunk sizes',async t=>{
 const f=await fixture(t),a=await seed(f),b=await seed(f,'Empty',false);
 f.store.set('runtime/bundles/file-manifest.json',new TextEncoder().encode('{}').buffer);
 const x=await expect(f.req(b.p+'/open'));assert.equal(x.canCompile,true);assert.equal(x.initialProof,null);assert.equal(x.bytes,null);
 const stem='projects/'+a.project.id+'/proofs/'+a.main.id,p=a.p+'/open';
 const original=f.store.get(stem+'.pdf'),meta=f.store.get(stem+'.json');
 for(const [key,override] of [[stem+'.pdf',null],[stem+'.json',null],[stem+'.json',new TextEncoder().encode('invalid').buffer],[stem+'.pdf',new TextEncoder().encode('NOT PDF!').buffer]]){
  if(override)f.store.set(key,override);else f.store.delete(key);
  const d=await expect(f.req(p));
  assert.equal(d.initialProof,null);assert.equal(d.bytes,null);assert.equal(d.canCompile,true);assert.equal(d.project.proof.id,a.main.id);
  f.store.set(stem+'.pdf',original);f.store.set(stem+'.json',meta);
 }
 const get=f.env.BUCKET.get.bind(f.env.BUCKET);
 f.env.BUCKET.get=async key=>{
  const obj=await get(key);if(key!==stem+'.pdf')return obj;
  const bytes=new Uint8Array(obj.body),sizes=[1,2,1,1,8,4,11];let i=0;
  const body=new ReadableStream({pull(c){if(i===bytes.length)return c.close();const n=Math.min(bytes.length,i+(sizes.shift()??3));c.enqueue(bytes.slice(i,n));i=n}});
  return {body,size:bytes.length};
 };
 const d=await expect(f.req(p));assert.equal(Buffer.from(d.bytes,'base64').toString(),pdf('main.tex'));
});
