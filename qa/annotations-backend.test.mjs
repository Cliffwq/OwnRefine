import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';

const id=()=>crypto.randomUUID();
const page=[[612,792]], paths=['main.tex','sections/chapter.tex'];
const old=['Alpha unique long phrase.\nrepeat repeat.\n','Beta unique chapter line.\n'];
const revised=['Alpha revised long phrase.\nrepeat repeat.\n','Beta revised chapter line.\n'];
const invalidPdf='%PDF-1.7\nsynthetic QA fixture only';
function onePagePdf(){
 const items=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'];
 let src='%PDF-1.7\n';
 const off=items.map((body,i)=>{const at=src.length;src+=(i+1)+' 0 obj\n'+body+'\nendobj\n';return at});
 const start=src.length;return src+'xref\n0 '+(off.length+1)+'\n0000000000 65535 f \n'+off.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(off.length+1)+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
}
const placeholder=onePagePdf();
async function expect(r,status){r=await r;assert.equal(r.status,status,await r.clone().text());return r.json();}
async function seed(f,title='Synthetic'){
 const {project:{id:p}}=await expect(f.json('/api/projects',{title}),201);
 const base='/api/projects/'+p;
 const put=(path,text,tag)=>f.req(base+'/file?path='+encodeURIComponent(path),{method:'PUT',body:text,headers:{[tag?'If-Match':'If-None-Match']:tag||'*'}});
 let sourceVersion;
 for(let i=0;i<paths.length;i++) ({sourceVersion}=await expect(put(paths[i],old[i]),200));
 await expect(f.req(base,{method:'PATCH',body:JSON.stringify({main:paths[0]})}),200);
 const fd=new FormData();fd.set('meta',JSON.stringify({pages:page,path:paths[0],sourceVersion}));fd.set('pdf',new Blob([placeholder]),'synthetic.pdf');
 const {proof}=await expect(f.req(base+'/proof',{method:'POST',body:fd}),201);
 const review=base+'/annotations', notes=[id(),id()];
 const add=(i,proofId=proof.id)=>f.json(review,{path:paths[0],proof:proofId,noteId:notes[i],quote:'Synthetic passage '+i,note:'Improve passage '+i,first:1,last:1,rects:[[1,.1,.2,.2,.02]]});
 const snapshot=()=>f.snapshot(p);
 const list=()=>expect(f.req(review+'?path='+paths[0]),200);
 return {p,base,review,sourceVersion,proof,notes,add,list,snapshot,put};
}
async function draft(f,o){
 const before=o.snapshot(), events=f.events.length;
 await expect(o.add(0),201);const {batch}=await expect(o.add(1),201);
 assert.equal(batch.notes.length,2);assert.equal(batch.status,'draft');
 const same=await expect(o.add(1),201);assert.equal(same.batch.stamp,batch.stamp);
 assert.deepEqual(o.snapshot(),before);assert.equal(f.events.length,events);
 return batch;
}
function replacements(o){
 return [{path:paths[0],before:'Alpha unique',after:'Alpha revised',notes:[o.notes[0]]},{path:paths[1],before:'Beta unique',after:'Beta revised',notes:[o.notes[1]]}];
}
const action=(f,o,b,name,body={})=>f.json(o.review+'/'+b.id+'/'+name,{stamp:b.stamp,...body});
async function stage(f,o){
 const before=o.snapshot(), b=await draft(f,o);
 const claim=await expect(action(f,o,b,'claim'),200);
 const staged=await expect(action(f,o,claim.batch,'stage',{replacements:replacements(o)}),200);
 assert.deepEqual(o.snapshot(),before);return staged.batch;
}
async function proposal(f,o,b){
 return expect(f.req(o.review+'/'+b.id+'/proposal'),200);
}
async function commit(f,o,b,{pdf=placeholder,hashes,meta={pages:page,diff:[],toc:[]},headers={}}={}){
 const fd=new FormData();fd.set('stamp',String(b.stamp));
 fd.set('hashes',JSON.stringify(hashes??(await proposal(f,o,b)).plan.files.map(({path,sha})=>({path,sha}))));
 fd.set('meta',JSON.stringify(meta));if(pdf!==null)fd.set('pdf',new Blob([pdf]),'review.pdf');
 return f.req(o.review+'/'+b.id+'/commit',{method:'POST',body:fd,headers});
}
test('two draft notes save without file/dispatch changes; GET/list never advances status',async t=>{
 const f=await fixture(t),o=await seed(f),b=await draft(f,o);
 assert.equal((await o.list()).active.stamp,b.stamp);
 assert.equal((await f.req(o.review+'/'+b.id+'/source?path=main.tex')).status,409);
 const args={project_id:o.p,path:'main.tex'};
 const rr=await expect(f.rpc('tools/call',{name:'paper_review_list',arguments:args}),200);
 assert.equal(rr.result.structuredContent.active.status,'draft');
 assert.equal((await o.list()).active.stamp,b.stamp);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM annotation_commit_guard').get().n,0);
});
test('owner boundary, wrong project/batch/proof, signed import, MCP scopes',async t=>{
 const f=await fixture(t),o=await seed(f),other=await seed(f,'Other'),b=await draft(f,o);
 assert.equal((await f.req(o.review+'?path=main.tex',{as:'none'})).status,403);
 assert.equal((await f.req(o.review+'?path=main.tex',{as:'other'})).status,403);
 assert.equal((await expect(f.rpc('tools/call',{name:'paper_review_list',arguments:{project_id:o.p}},{as:'other'}),200)).result.isError,true);
 assert.equal((await expect(f.rpc('tools/call',{name:'paper_review_source',arguments:{project_id:other.p,batch_id:b.id,path:'main.tex'}}),200)).result.isError,true);
 assert.equal((await expect(f.rpc('tools/call',{name:'paper_review_commit',arguments:{project_id:o.p,batch_id:b.id}}),200)).result.isError,true);
 assert.equal((await f.req('/internal/import'+o.review.slice(4)+'?path=main.tex',{as:'key'})).status,403);
 assert.equal((await o.add(0,other.proof.id)).status,409);
 assert.equal((await f.json(o.review+'/'+b.id+'/claim',{stamp:b.stamp},{headers:{Origin:'https://foreign.example'}})).status,403);
 const tools=(await expect(f.rpc('tools/list',{}),200)).result.tools;
 assert.deepEqual(tools.map(x=>x.name).sort(),['paper_project_create','paper_project_delete','paper_project_files','paper_project_read','paper_project_upload','paper_review_claim','paper_review_list','paper_review_source','paper_review_submit']);
 assert.equal(tools.find(x=>x.name==='paper_review_submit').inputSchema.properties.replacements.items.properties.notes.maxItems,1);
 const claimed=await expect(f.rpc('tools/call',{name:'paper_review_claim',arguments:{project_id:o.p,batch_id:b.id,stamp:b.stamp}}),200);
 assert.equal(claimed.result.structuredContent.batch.status,'reviewing');
 const read=await expect(f.rpc('tools/call',{name:'paper_review_source',arguments:{project_id:o.p,batch_id:b.id,path:paths[1],first_line:1,line_count:1}}),200);
 assert.equal(read.result.structuredContent.text,old[1].trim());
});
test('reject incomplete, duplicate source snippet and overlapping edits; valid stage is still read-only',async t=>{
 const f=await fixture(t),o=await seed(f),b=await draft(f,o),c=(await expect(action(f,o,b,'claim'),200)).batch;
 const before=o.snapshot(), r=replacements(o);
 for(const notes of [[],o.notes,[id()],[o.notes[0],o.notes[0]]])
  assert.equal((await action(f,o,c,'stage',{replacements:[{...r[0],notes},r[1]]})).status,400);
 assert.equal((await action(f,o,c,'stage',{replacements:r.slice(0,1)})).status,400);
 assert.equal((await action(f,o,c,'stage',{replacements:[{...r[0],before:'repeat'},r[1]]})).status,409);
 assert.equal((await action(f,o,c,'stage',{replacements:[r[0],{...r[1],path:paths[0],before:'unique long'}]})).status,409);
 assert.equal((await action(f,o,c,'stage',{replacements:[r[0],{...r[1],path:'../escape.tex'}]})).status,400);
 assert.deepEqual(o.snapshot(),before);
 const ok=(await expect(action(f,o,c,'stage',{replacements:r}),200)).batch;
 assert.equal((await proposal(f,o,ok)).plan.files.length,2);assert.deepEqual(o.snapshot(),before);
 assert.equal((await commit(f,o,ok,{pdf:null})).status,400);
 assert.deepEqual(o.snapshot(),before);
});
test('two changed source files and one proof/spec publish in a single revision; duplicate rejected',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),before=o.snapshot();
 const {batch,proof}=await expect(commit(f,o,b),201);
 assert.equal(batch.status,'applied');assert.equal(batch.resultProof,proof.id);
 const after=o.snapshot();assert.equal(after.version,before.version+2);assert.equal(after.proofs.length,2);
 assert.deepEqual(after.files.map(x=>x.text),revised);
 const meta=await expect(f.req(o.base+'/proof/'+proof.id+'.json'),200);
 assert.equal(meta.sourceVersion,after.version);assert.deepEqual(meta.annotationRevision,{batch:b.id,count:2,links:replacements(o).map(r=>({path:r.path,start:0,end:r.before.length,noteId:r.notes[0]}))});assert.equal(meta.prevCount,1);
 assert.equal(Buffer.from((await expect(f.req(o.base+'/proof/'+proof.id+'/content'),200)).bytes,'base64').toString(),placeholder);
 assert.equal((await commit(f,o,b,{hashes:[]})).status,409);assert.deepEqual(o.snapshot(),after);
 assert.equal((await o.list()).history.length,1);assert.equal((await o.list()).active,null);
});
test('transaction rollback and R2 half-write retain old draft, then retry works',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),before=o.snapshot();
 const hashes=(await proposal(f,o,b)).plan.files;
 f.faults.dbFailIndex=2;
 assert.equal((await commit(f,o,b,{hashes})).status,409);
 assert.deepEqual(o.snapshot(),before);assert.equal((await o.list()).active.stamp,b.stamp);
 f.faults.r2PutCount=3;
 assert.equal((await commit(f,o,b,{hashes})).status,503);
 assert.deepEqual(o.snapshot(),before);assert.equal((await o.list()).active.status,'staged');
 const failed=(await expect(action(f,o,b,'fail',{error:'Compiler refused synthetic input'}),200)).batch;
 assert.equal((await commit(f,o,failed,{hashes})).status,409);assert.deepEqual(o.snapshot(),before);
 const retried=(await expect(action(f,o,failed,'retry'),200)).batch;
 assert.equal((await commit(f,o,retried,{hashes})).status,201);
 assert.deepEqual(o.snapshot().files.map(x=>x.text),revised);
});
test('intervening owner edit in the D1 window prevents partial commit and preserves edit',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),before=o.snapshot(),hashes=(await proposal(f,o,b)).plan.files;
 f.faults.beforeBatch=()=>expect(o.put(paths[1],'Independent edit.\n',before.files[1].etag),200);
 assert.equal((await commit(f,o,b,{hashes})).status,409);
 const after=o.snapshot();assert.equal(after.version,before.version+1);assert.deepEqual(after.proofs,before.proofs);
 assert.deepEqual(after.files.map(x=>x.text),[old[0],'Independent edit.\n']);
 assert.equal(after.objects.length,before.objects.length+1); // retain the replaced source for the old proof
 assert.equal((await f.req(o.review+'/'+b.id+'/proposal')).status,409);
});
test('retrying commit after a lost D1 acknowledgement does not delete an already committed PDF',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o);f.faults.loseAck=true;
 const {proof}=await expect(commit(f,o,b),201);
 assert.equal(o.snapshot().proofs.length,2);assert.equal((await f.req(o.base+'/proof/'+proof.id+'/content')).status,200);
 assert.equal((await commit(f,o,b,{hashes:[]})).status,409);assert.equal(o.snapshot().proofs.length,2);
});
test('two simultaneous commit requests have one winner and exactly one published revision',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),hashes=(await proposal(f,o,b)).plan.files;
 const statuses=(await Promise.all([commit(f,o,b,{hashes}),commit(f,o,b,{hashes})])).map(r=>r.status).sort();
 assert.deepEqual(statuses,[201,409]);assert.equal(o.snapshot().proofs.length,2);assert.equal(o.snapshot().objects.length,8); // two old immutable sources remain available
});



test('reject incomplete PDF bytes before transactional publish',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),before=o.snapshot();
 const r=await commit(f,o,b,{pdf:invalidPdf});
 assert.equal(r.status,400);assert.deepEqual(o.snapshot(),before);
});

test('commit rejects stale stamp and mismatching source hashes without writes',async t=>{
 const f=await fixture(t),o=await seed(f),b=await stage(f,o),before=o.snapshot();
 const hashes=(await proposal(f,o,b)).plan.files;
 assert.equal((await commit(f,o,{...b,stamp:b.stamp-1},{hashes})).status,409);
 assert.equal((await commit(f,o,b,{hashes:[...hashes.slice(0,1),{...hashes[1],sha:'0'.repeat(64)}]})).status,409);
 assert.deepEqual(o.snapshot(),before);assert.equal((await o.list()).active.status,'staged');
});


test('one note can own multiple edits while ambiguous PDF fragments stay unassigned',async t=>{
 const f=await fixture(t),o=await seed(f),b=await draft(f,o),c=(await expect(action(f,o,b,'claim'),200)).batch;
 const edits=[...replacements(o),{path:paths[0],before:'long phrase',after:'short phrase',notes:[o.notes[0]]}];
 const staged=(await expect(action(f,o,c,'stage',{replacements:edits}),200)).batch;
 const diff=[['Beta unique','Beta revised'],['long','short'],['Alpha unique','Alpha revised'],['unique','revised']].map(([old,value])=>({kind:'replace',old,new:value,noteId:id()}));
 const {proof}=await expect(commit(f,o,staged,{meta:{pages:page,diff}}),201);
 const meta=await expect(f.req(o.base+'/proof/'+proof.id+'.json'),200);
 assert.deepEqual(meta.diff.map(d=>d.noteId),[o.notes[1],o.notes[0],o.notes[0],null]);
 assert.equal(meta.annotationRevision.links.filter(l=>l.noteId===o.notes[0]).length,2);
});
