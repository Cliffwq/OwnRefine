import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';
import {createRevisionCursor,indexRevision} from '../client/revision-navigation.mjs';

const ok=async(req,code=200)=>{const r=await req,txt=await r.text();assert.equal(r.status,code,txt);return JSON.parse(txt)};
async function project(f){
 const project=(await ok(f.json('/api/projects',{title:'Synthetic PDF'}),201)).project,base='/api/projects/'+project.id;
 let etag;
 const publish=async(meta={})=>{
  const {file,sourceVersion}=await ok(f.req(base+'/file?path=main.tex',{method:'PUT',body:crypto.randomUUID(),headers:etag?{'If-Match':etag}:{'If-None-Match':'*'}}));
  etag=file.etag;
  const fd=new FormData();fd.set('meta',JSON.stringify({path:'main.tex',sourceVersion,pages:[[612,792]],...meta}));
  fd.set('pdf',new Blob(['%PDF-1.4\n'+sourceVersion+'\n%%EOF\n']),'test.pdf');
  return (await ok(f.req(base+'/proof',{method:'POST',body:fd}),201)).proof;
 };
 const route=r=>base+'/proof/'+r.id+'/basis';
 return {project,publish,route};
}
test('legacy basis resolves a repeated revision to its original predecessor, without writes and only for the owner',async t=>{
 const f=await fixture(t),p=await project(f),other=await project(f), group=crypto.randomUUID();
 const a=await p.publish(),b=await p.publish({proofRevision:{id:group}}),c=await p.publish({proofRevision:{id:group}}),q=await other.publish();
 const snapshot=f.snapshot(p.project.id),writes=f.events.length;
 assert.equal((await ok(f.req(p.route(a)))).proof,null);
 for(const row of [b,c])assert.deepEqual(Object.keys((await ok(f.req(p.route(row)))).proof).sort(),['id','path','pdfHash','sourceVersion']);
 assert.equal((await ok(f.req(p.route(c)))).proof.id,a.id);
 assert.equal((await f.req(p.route(c),{as:'none'})).status,403);
 assert.equal((await f.req(p.route(c),{as:'other'})).status,403);
 assert.equal((await f.req(p.route(q))).status,404);
 assert.equal((await f.req(p.route(c).replace('/api/','/internal/import/'),{as:'key'})).status,403);
 assert.deepEqual(f.snapshot(p.project.id),snapshot);assert.equal(f.events.length,writes);
});
test('legacy applied batch uses the exact validated original PDF, not the intervening publication',async t=>{
 const f=await fixture(t),p=await project(f),group=crypto.randomUUID(),now=Date.now();
 const a=await p.publish(),b=await p.publish(),c=await p.publish({annotationRevision:{batch:group,count:1}});
 f.sql.prepare("INSERT INTO annotation_batches(id,project,path,status,notes,baseProof,resultProof,baseVersion,created,updated) VALUES(?,?,?,'applied','[]',?,?,?,?,?)").run(group,p.project.id,'main.tex',a.id,c.id,a.sourceVersion,now,now);
 const {proof}=await ok(f.req(p.route(c)));assert.equal(proof.id,a.id);assert.notEqual(proof.id,b.id);
});

test('opening a retained historical proof anchors every step to that version, with no writes or recompilation',async t=>{
 const f=await fixture(t), p=await project(f), root='/api/projects/'+p.project.id, pages=[[612,792],[612,792],[612,792]];
 const historical=await p.publish({pages,proofRevision:{id:crypto.randomUUID()},textDiffSchema:4,diff:[
  {kind:'delete',old:'Remove this sentence.',new:'',marks:[[2,78,70,1.1,12,1]]},
  {kind:'replace',old:'An older statement was reported.',new:'The new statement goes on two lines.',marks:[[3,78,320,120,12,3],[3,78,335,80,12,3]]},
 ],attachmentDiff:[{path:'figures/plot.pdf',p:1,x:78,y:210,w:280,h:340}]});
 await ok(f.req(root,{method:'PATCH',body:JSON.stringify({main:'main.tex'})}));
 const latest=await p.publish({pages,proofRevision:{id:crypto.randomUUID()},textDiffSchema:4,diff:[
  {kind:'format',format:'bold',old:'A word',new:'A word',marks:[[1,90,480,120,12,1]]},
 ]});
 await f.settle();
 const snapshot=f.snapshot(p.project.id),from=f.transactions.length,writes=f.events.length;
 const {entries}=await ok(f.req(root+'/revisions'));
 assert.equal(entries[0].id,latest.id);assert.equal(entries[1].id,historical.id);
 async function open(item){
  const link=root+'/proof/'+item.id;
  const [meta,body]=await Promise.all([ok(f.req(link+'.json')),ok(f.req(link+'/content'))]);
  const digest=await crypto.subtle.digest('SHA-256',Buffer.from(body.bytes,'base64'));
  assert.equal(Buffer.from(digest).toString('hex'),meta.pdfHash);
  return indexRevision(meta.diff,meta.attachmentDiff??[],meta.pages).locations;
 }
 const jumps=[],cursor=createRevisionCursor(()=>{},v=>jumps.push([v.kind,...v.rect.slice(0,3)]));
 cursor.show(await open(entries[0]));cursor.step(1);
 cursor.show(await open(entries[1]));
 assert.deepEqual(jumps,[['format',1,90,480]]);
 cursor.step(1);cursor.step(1);cursor.step(1);cursor.step(-1);
 assert.deepEqual(jumps.slice(1),[['asset',1,78,210],['delete',2,78,70],['replace',3,78,320],['delete',2,78,70]]);
 assert.ok(f.transactions.slice(from).every(r=>r.method==='GET'&&!r.url.startsWith('/engine/')));
 assert.equal(f.events.length,writes);assert.deepEqual(f.snapshot(p.project.id),snapshot);
});
