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
async function commit(a,b,refs,state){
 const fd=new FormData();fd.set('stamp',String(b.stamp));fd.set('hashes',JSON.stringify(refs));
 if(state)fd.set('state',JSON.stringify(state));fd.set('meta',JSON.stringify({pages,diff:[],toc:[]}));fd.set('pdf',new Blob([pdf]),'synthetic.pdf');
 return a.f.req(route(a,b)+'/commit',{method:'POST',body:fd});
}

const fresh=(v)=>({engine:'pdflatex',runtime:'siglum-0.2.2',preamble:'test-digest',files:{'.aux':'\\relax\n'+v,'@/sections/result.aux':'\\relax\n'+v,'.bbl':'synthetic bibliography'}});
const getState=(a,r,opts={})=>a.f.req(a.base+'/proof/'+r+'/state',opts);
async function nextSource(a,tag='second'){
 const list=await ok(a.f.req(a.base),200);
 return (await ok(a.f.req(a.base+'/file?path=main.tex',{method:'PUT',body:'Alpha exact phrase. '+tag,headers:{'If-Match':list.files[0].etag}}),200)).sourceVersion;
}
function submit(a,ver,state,{as='owner',badPdf=false}={}){
 const fd=new FormData();fd.set('meta',JSON.stringify({pages,path:'main.tex',sourceVersion:ver}));fd.set('pdf',new Blob([badPdf?'%PDF-truncated synthetic':pdf]),'synthetic.pdf');
 if(state!==undefined)fd.set('state',JSON.stringify(state));
 const base=as==='key'?a.base.replace('/api','/internal/import'):a.base;
 return a.f.req(base+'/proof',{method:'POST',body:fd,as});
}
test('state is scoped to one successful proof; ACL, import isolation and usage',async t=>{
 const a=await seed(t),b=await seed(t),v=await nextSource(a),state=fresh('first');
 await ok(getState(a,a.proof.id),404);
 await ok(submit(a,v,state,{as:'key'}),403);
 await ok(submit(a,v,state,{badPdf:true}),400);
 const {proof}=await ok(submit(a,v,state),201);
 assert.deepEqual(await ok(getState(a,proof.id),200),state);
 assert.equal((await getState(a,proof.id)).headers.get('content-disposition'),null);
 await ok(getState(a,proof.id,{as:'other'}),403);await ok(getState(a,proof.id,{as:'none'}),403);
 await ok(getState(b,proof.id),404);
 await ok(a.f.req(a.base.replace('/api','/internal/import')+'/proof/'+proof.id+'/state',{as:'key'}),403);
 const {project}=await ok(a.f.req(a.base),200);
 const out=a.snapshot().objects.filter(k=>k.includes(proof.id));
 assert.equal(proof.bytes,out.reduce((n,k)=>n+a.f.store.get(k).byteLength,0));
 assert.ok(project.bytes>=proof.bytes);
 const {proof:duplicate}=await ok(submit(a,v,fresh('overwrite attempt')),200);
 assert.equal(duplicate.id,proof.id);assert.deepEqual(await ok(getState(a,proof.id),200),state);
 const now=await nextSource(a,'third'), {proof:n}=await ok(submit(a,now),201);
 await ok(getState(a,n.id),404);assert.deepEqual(await ok(getState(a,proof.id),200),state);
 await ok(submit(a,v,state),409);
});
test('invalid auxiliary types, oversized payloads and bad paths do not write',async t=>{
 const a=await seed(t),v=await nextSource(a),before=a.snapshot();
 const keys=['../evil.aux','@/sections/../evil.aux','@/texlive/engine.aux','@/texlive2026/engine.aux','/sections/direct.aux','main.log','main.synctex.gz','refs.bib','@/sections/results.bbl','@//x.aux','C:/x.aux','foo\u0000.aux'];
 for(const k of keys)await ok(submit(a,v,{...fresh('bad'),files:{[k]:'nope'}}),400);
 await ok(submit(a,v,{...fresh('bad'),files:{'.aux':'é'.repeat(320*1024)}}),400);
 await ok(submit(a,v,{...fresh('bad'),files:{'.aux':'null\u0000byte'}}),400);
 assert.deepEqual(a.snapshot(),before);
 await ok(submit(a,v,{...fresh('valid'),files:{'@/chapter.aux':'\\relax','refs-blx.bib':'synthetic'}}),201);
});
test('regular proof R2 failure and concurrent same-version proof leave winner state only',async t=>{
 const a=await seed(t),v=await nextSource(a),before=a.snapshot();
 a.f.faults.r2PutCount=3;
 await ok(submit(a,v,fresh('partial failure')),500,503);
 assert.deepEqual(a.snapshot(),before);
 const variants=[fresh('race A'),fresh('race B')];
 const results=await Promise.all(variants.map(s=>submit(a,v,s)));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
 const winner=results.findIndex(r=>r.status===201);
 const [one,two]=await Promise.all(results.map(r=>r.json()));
 assert.equal(one.proof.id,two.proof.id);
 assert.deepEqual(await ok(getState(a,one.proof.id),200),variants[winner]);
 assert.equal(a.snapshot().objects.length,before.objects.length+3);
});
test('annotation state is published with expected revision only, including stale D1 and R2 failure',async t=>{
 const a=await seed(t),b=await staged(a),refs=await hashes(a,b),before=a.snapshot();
 a.f.faults.r2PutCount=4;
 await ok(commit(a,b,refs,fresh('R2 lose')),503);
 assert.deepEqual(a.snapshot(),before);
 a.f.faults.dbFailIndex=2;
 await ok(commit(a,b,refs,fresh('D1 lose')),409);
 assert.deepEqual(a.snapshot(),before);
 const states=[fresh('winner A'),fresh('winner B')],results=await Promise.all(states.map(s=>commit(a,b,refs,s)));
 assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
 const index=results.findIndex(r=>r.status===201),{proof}=await results[index].json();
 assert.deepEqual(await ok(getState(a,proof.id),200),states[index]);
 assert.equal(a.snapshot().version,before.version+1);
 assert.equal(a.snapshot().objects.length,before.objects.length+4);
 await ok(getState(a,a.proof.id),404);
});
