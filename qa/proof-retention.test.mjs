import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';
const path='main.tex';
function onePagePdf(){
 const items=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'];
 let src='%PDF-1.7\n';
 const off=items.map((body,i)=>{const at=src.length;src+=(i+1)+' 0 obj\n'+body+'\nendobj\n';return at});
 const start=src.length;return src+'xref\n0 '+(off.length+1)+'\n0000000000 65535 f \n'+off.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(off.length+1)+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
}
const data=onePagePdf();
const pages=[[612,792]], good={layoutHash:'d'.repeat(64),layoutEngine:'Siglum 0.2.2/pdfLaTeX'};
async function asJson(r,code=200){r=await r;const raw=await r.text();assert.equal(r.status,code,raw);return JSON.parse(raw)}
async function seed(t){
 const f=await fixture(t),p=(await asJson(f.json('/api/projects',{title:'Retention fixture'}),201)).project.id;
 const base='/api/projects/'+p;
 async function put(name,body){
  const old=f.sql.prepare('SELECT etag FROM files WHERE project=? AND path=?').get(p,name);
  return asJson(f.req(base+'/file?path='+encodeURIComponent(name),{method:'PUT',body,headers:old?{'If-Match':old.etag}:{'If-None-Match':'*'}}));
 }
 async function publish(n,opt={}){
  const {sourceVersion}=await put(path,'Synthetic source '+n);
  const fd=new FormData();fd.set('meta',JSON.stringify({pages,path,sourceVersion,...opt.legacy?{}:{...good,...opt.engine?{layoutEngine:opt.engine}:{}},
    proofRevision:{id:opt.key??String(n)},diff:opt.hidden?[]:[{}]}));fd.set('pdf',new Blob([data]),'fixture.pdf');
  const {proof}=await asJson(f.req(base+'/proof',{method:'POST',body:fd}),201);
  await f.settle();
  return proof;
 }
 return {f,p,base,put,publish,preview:r=>f.req(base+'/proof/'+r.id+'/content'),key:(r,s)=>'projects/'+p+'/proofs/'+r.id+s};
}
test('keep five latest distinct visible revisions, remove an older duplicate, keep metadata and exact accounting',async t=>{
 const a=await seed(t), rows=[];
 await a.put('figs/plot.txt','OLD IMAGE');
 for(let i=1;i<=7;i++){
   if(i===4)await a.put('figs/plot.txt','NEW IMAGE');
   rows.push(await a.publish(i,i===4?{key:'3'}:{}));
 }
 // Visible groups newest: 7,6,5,3 (revision 4 PDF),2. Revision 1 and the older duplicate revision 3 are prunable.
 for(const [i,r] of rows.entries())assert.equal((await a.preview(r)).status,[0,2].includes(i)?404:200);
 for(const [i,r] of rows.entries()){
  const json=await asJson(a.f.req(a.base+'/proof/'+r.id+'.json'));
  assert.equal(json.layoutHash,good.layoutHash);
  const hist=await asJson(a.f.req(a.base+'/proof-sources?proof='+r.id));
  assert.deepEqual(hist.files.map(x=>x.path).sort(),['figs/plot.txt','main.tex']);
  const key=Buffer.from('figs/plot.txt').toString('base64url');
  const plot=await asJson(a.f.req(a.base+'/proof-sources?proof='+r.id+'&key='+key));
  assert.equal(Buffer.from(plot.bytes,'base64').toString(),i<3?'OLD IMAGE':'NEW IMAGE');
  const row=a.f.sql.prepare('SELECT bytes FROM proofs WHERE id=?').get(r.id);
  assert.equal(row.bytes,a.f.store.get(a.key(r,'.json')).byteLength+([0,2].includes(i)?0:Buffer.byteLength(data)));
 }
 assert.equal((await a.f.req(a.base+'/proof/'+rows[0].id+'.pdf')).status,404);
});
test('leave legacy or incomplete historical records untouched; a new invisible latest is preserved',async t=>{
 const a=await seed(t),old=await a.publish(1,{legacy:true}), broken=await a.publish(2);
 const key=a.f.sql.prepare('SELECT key FROM files WHERE project=? AND path=?').get(a.p,path).key;
 await a.publish(3);a.f.store.delete(key);
 for(let i=4;i<=8;i++)await a.publish(i);
 const latest=await a.publish(9,{hidden:true});
 assert.equal((await a.preview(old)).status,200);
 assert.equal((await a.preview(broken)).status,200);
 assert.equal((await a.preview(latest)).status,200);
});
test('historical source reconstruction remains exact across more than 1500 changes',async t=>{
 const a=await seed(t);await a.put('figures/shared.txt','Original retained bytes');const oldest=await a.publish(1);
 const legacyKey=a.f.sql.prepare('SELECT key FROM files WHERE project=? AND path=?').get(a.p,path).key;
 const updates=a.f.sql.prepare('UPDATE files SET updated=updated+1 WHERE project=? AND path=?');
 a.f.sql.exec('BEGIN');for(let i=0;i<1510;i++)updates.run(a.p,path);a.f.sql.exec('COMMIT');
 const state=await asJson(a.f.req(a.base+'/proof-sources?proof='+oldest.id+'&key='+Buffer.from(path).toString('base64url')));
 assert.equal(Buffer.from(state.bytes,'base64').toString(),'Synthetic source 1');assert.ok(a.f.store.has(legacyKey));
});
test('a full-size project still prunes a reproducible PDF and preserves every input',async t=>{
 const a=await seed(t),rows=[];
 // Exercise more than the previous 30-object recovery-check limit. The private
 // research project currently has about 37 inputs, not just one TeX file.
 for(let i=0;i<38;i++)await a.put('assets/figure-'+i+'.txt','Synthetic input '+i);
 for(let i=1;i<=7;i++)rows.push(await a.publish(i));
 assert.equal((await a.preview(rows[0])).status,404);
 assert.equal((await a.preview(rows[1])).status,404);
 for(const p of rows.slice(-5))assert.equal((await a.preview(p)).status,200);
 assert.equal((await asJson(a.f.req(a.base+'/proof-sources?proof='+rows[0].id))).files.length,39);
});
test('changing the engine does not discard old versions that require the old runtime',async t=>{
 const a=await seed(t),different=await a.publish(1,{engine:'Previous PDF engine'});
 for(let i=2;i<=8;i++)await a.publish(i);
 assert.equal((await a.preview(different)).status,200);
});
