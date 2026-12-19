import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';

const pages=[[612,792]];
function syntheticPdf(){
 let pdf='%PDF-1.7\n',xrefs=[];
 const rows=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'];
 rows.forEach((r,i)=>{xrefs.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+r+'\nendobj\n'});
 const offset=pdf.length;
 return pdf+'xref\n0 4\n0000000000 65535 f \n'+xrefs.map(i=>String(i).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n';
}
const pdf=syntheticPdf();
const route=(a,b)=>a.review+'/'+b.id;
const send=(f,p,method,value,as='owner')=>f.req(p,{method,as,body:JSON.stringify(value),headers:{'Content-Type':'application/json'}});
async function ok(r,...status){r=await r;const raw=await r.text();assert.ok(status.includes(r.status),'Expected '+status.join('/')+', got '+r.status+': '+raw);return raw?JSON.parse(raw):{}}
async function seed(t,count=2){
 const f=await fixture(t),{project:{id}}=await ok(f.json('/api/projects',{title:'Synthetic annotations QA'}),201);
 const base='/api/projects/'+id,review=base+'/annotations';
 const {sourceVersion}=await ok(f.req(base+'/file?path=main.tex',{method:'PUT',body:'Alpha exact phrase. Other exact phrase.\n',headers:{'If-None-Match':'*'}}),200);
 await ok(send(f,base,'PATCH',{main:'main.tex'}),200);
 const fd=new FormData();fd.set('meta',JSON.stringify({pages,path:'main.tex',sourceVersion}));fd.set('pdf',new Blob([pdf]),'synthetic.pdf');
 const {proof}=await ok(f.req(base+'/proof',{method:'POST',body:fd}),201);
 const notes=Array.from({length:count},()=>crypto.randomUUID());let batch;
 for(const [i,noteId] of notes.entries())({batch}=await ok(f.json(review,{path:'main.tex',proof:proof.id,noteId,quote:'Synthetic excerpt '+i,note:'Synthetic note original '+i,first:1,last:1,rects:[[1,.11,.22,.23,.02]]}),201));
 return {f,id,base,review,notes,batch,proof,snapshot:()=>f.snapshot(id),list:()=>ok(f.req(review+'?path=main.tex'),200)};
}
const action=(a,b,key,extra={})=>a.f.json(route(a,b)+'/'+key,{stamp:b.stamp,...extra});
const note=(a,b,index,method,extra={},as='owner')=>send(a.f,route(a,b)+'/note/'+a.notes[index],method,{stamp:b.stamp,...extra},as);
const details=(a,b,as='owner')=>a.f.req(route(a,b)+'/notes',{as});
const revise=a=>a.notes.map((id,i)=>({path:'main.tex',before:i?'Other exact phrase.':'Alpha exact phrase.',after:i?'Other revised phrase.':'Alpha revised phrase.',notes:[id]}));
async function staged(a){
 const {batch}=await ok(action(a,a.batch,'claim'),200);
 return (await ok(action(a,batch,'stage',{replacements:revise(a)}),200)).batch;
}
async function hashes(a,b){
 const {plan}=await ok(a.f.req(route(a,b)+'/proposal'),200);
 return plan.files.map(({path,sha})=>({path,sha}));
}
async function commit(a,b,refs){
 const fd=new FormData();fd.set('stamp',String(b.stamp));fd.set('hashes',JSON.stringify(refs));
 fd.set('meta',JSON.stringify({pages,diff:[],toc:[]}));fd.set('pdf',new Blob([pdf]),'synthetic.pdf');
 return a.f.req(route(a,b)+'/commit',{method:'POST',body:fd});
}
test('draft owner edits and deletes notes; stale and non-owner operations are rejected',async t=>{
 const a=await seed(t),b=a.batch,before=a.snapshot();
 await ok(note(a,b,0,'PATCH',{text:'forged'},'other'),403);
 await ok(note(a,b,0,'DELETE',{},'none'),403);
 const {batch:c}=await ok(note(a,b,0,'PATCH',{text:'Updated note'}),200);
 assert.ok(c.stamp>b.stamp);assert.equal(c.status,'draft');
 assert.deepEqual(c.notes.map(n=>n.text),['Updated note','Synthetic note original 1']);
 assert.equal(c.notes[0].quote,b.notes[0].quote);assert.deepEqual(c.notes[0].rects,b.notes[0].rects);
 await ok(note(a,b,0,'DELETE'),409,412);
 await ok(note(a,c,0,'PATCH',{text:'   '}),400);
 await ok(note(a,c,0,'DELETE'),200);
 const {active}=await a.list();
 assert.deepEqual(active.notes.map(n=>n.id),[a.notes[1]]);
 assert.deepEqual(a.snapshot(),before);
});
for(const status of ['reviewing','staged','failed']){
 test(status+' must be explicitly returned to draft; stale proposal cannot be published',async t=>{
  const a=await seed(t),before=a.snapshot();
  let b,refs=[];
  if(status==='reviewing')({batch:b}=await ok(action(a,a.batch,'claim'),200));
  else {b=await staged(a);refs=await hashes(a,b);if(status==='failed')({batch:b}=await ok(action(a,b,'fail',{error:'Synthetic compiler error'}),200))}
  assert.equal(b.status,status);
  await ok(note(a,b,0,'PATCH',{text:'Unapproved change'}),409,412);
  await ok(note(a,b,0,'DELETE'),409,412);
  const {batch:c}=await ok(note(a,b,0,'PATCH',{text:'New draft note',returnToDraft:true}),200);
  assert.ok(c.stamp>b.stamp);assert.equal(c.status,'draft');assert.equal(c.notes[0].text,'New draft note');
  await ok(action(a,b,'stage',{replacements:revise(a)}),409,412);
  await ok(a.f.req(route(a,b)+'/proposal'),409,404);
  await ok(await commit(a,b,refs),409,412);
  assert.deepEqual(a.snapshot(),before);
 });
}
test('deleting the last staged note invalidates review and cannot publish a stale proposal',async t=>{
 const a=await seed(t,1),b=await staged(a),refs=await hashes(a,b),before=a.snapshot();
 await ok(note(a,b,0,'DELETE',{returnToDraft:true}),200);
 let {active}=await a.list();
 assert.ok(!active||active.status==='draft'&&active.notes.length===0);
 await ok(await commit(a,b,refs),404,409,412);
 await ok(action(a,b,'stage',{replacements:revise(a)}),404,409,412);
 assert.deepEqual(a.snapshot(),before);
});
test('completed notes can be edited/deleted without changing source, PDF, or original summary count',async t=>{
 const a=await seed(t),b=await staged(a),refs=await hashes(a,b);
 const {batch:c,proof}=await ok(await commit(a,b,refs),201);
 const after=a.snapshot(),history=(await a.list()).history[0],meta=a.base+'/proof/'+proof.id+'.json',content=a.base+'/proof/'+proof.id+'/content';
 const oldMetadata=await ok(a.f.req(meta),200),oldContent=await ok(a.f.req(content),200);
 assert.equal(history.count,2);
 await ok(details(a,c,'other'),403);
 const d=(await ok(note(a,c,0,'PATCH',{text:'Visible corrected commentary'}),200)).batch;
 assert.equal(d.status,'applied');assert.equal(d.resultProof,proof.id);
 await ok(note(a,c,1,'DELETE'),409,412);
 await ok(note(a,d,1,'DELETE'),200);
 const complete=await ok(details(a,d),200);
 assert.deepEqual(complete.batch.notes.map(n=>n.text),['Visible corrected commentary']);
 assert.equal(complete.batch.count,2);
 assert.doesNotMatch(JSON.stringify(complete),/Synthetic note original 1/);
 const summary=(await a.list()).history[0];
 for(const k of ['id','count','status','path','baseVersion','baseProof','resultProof'])assert.deepEqual(summary[k],history[k]);
 assert.equal((await a.list()).active,null);
 assert.deepEqual(a.snapshot(),after);
 assert.deepEqual(await ok(a.f.req(meta),200),oldMetadata);
 assert.deepEqual(await ok(a.f.req(content),200),oldContent);
});
