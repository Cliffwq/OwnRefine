import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';
const create=async(f,title)=>(await (await f.json('/api/projects',{title})).json()).project.id;
const call=async(f,p,title,opts={})=>(await (await f.rpc('tools/call',{name:'paper_project_delete',arguments:{project_id:p,confirm_title:title}},opts)).json()).result;
const del=(f,p,title,opts={})=>f.req('/api/projects/'+p,{method:'DELETE',body:JSON.stringify({confirm_title:title}),headers:{'Content-Type':'application/json',...opts.headers},...opts});
async function populate(f,p){
 const put=await f.req('/api/projects/'+p+'/file?path=main.tex',{method:'PUT',body:'Source',headers:{'If-None-Match':'*'}});
 assert.equal(put.status,200);
 const etag=(await put.json()).file.etag;
 assert.equal((await f.req('/api/projects/'+p+'/file?path=main.tex',{method:'PUT',body:'Revision',headers:{'If-Match':etag}})).status,200);
 const proof=crypto.randomUUID(),batch=crypto.randomUUID(),now=Date.now();
 f.sql.prepare('INSERT INTO proofs(id,project,path,sourceVersion,bytes,updated) VALUES(?,?,?,?,?,?)').run(proof,p,'main.tex',2,1,now);
 f.sql.prepare('INSERT INTO views(project,path,page,y,x,zoom,ts) VALUES(?,?,?,?,?,?,?)').run(p,'main.tex',1,0,0,'fit',now);
 f.sql.prepare('INSERT INTO annotation_batches(id,project,path,status,notes,created,updated) VALUES(?,?,?,?,?,?,?)').run(batch,p,'main.tex','draft','[]',now,now);
 for(const suffix of ['.pdf','.json','.state'])await f.env.BUCKET.put('projects/'+p+'/proofs/'+proof+suffix,'proof');
 await f.env.BUCKET.put('import-staging/'+p+'/example/0','chunk');
}
const verifyGone=(f,p)=>{for(const table of ['files','proofs','views','file_changes','annotation_batches'])assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM '+table+' WHERE project=?').get(p).n,0,table);assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM projects WHERE id=?').get(p).n,0);assert.equal([...f.store.keys()].filter(k=>k.startsWith('projects/'+p+'/')||k.startsWith('import-staging/'+p+'/')).length,0)};
test('MCP verifies ID, exact title and owner and purges all records and R2 objects without touching another project',async t=>{
 const f=await fixture(t),p=await create(f,'Delete me'),q=await create(f,'Keep me');await populate(f,p);await populate(f,q);await f.env.BUCKET.put('runtime/shared','shared');
 const before=f.snapshot(q);
 for(const as of ['none','other','key'])assert.equal((await call(f,p,'Delete me',{as})).isError,true);
 assert.equal((await call(f,q,'Delete me')).isError,true);assert.equal((await call(f,p,'wrong')).isError,true);
 assert.equal((await del(f,p,'Delete me',{headers:{Origin:'https://evil.invalid'}})).status,403);
 const result=(await call(f,p,'Delete me')).structuredContent;assert.equal(result.deleted,true);assert.equal(result.storage_clean,true);assert.ok(result.objects_deleted>=6);
 verifyGone(f,p);assert.deepEqual(f.snapshot(q),before);assert.ok(f.store.has('runtime/shared'));
 assert.equal((await call(f,p,'Delete me')).structuredContent.deleted,true);
 const re=(await (await f.rpc('tools/call',{name:'paper_project_create',arguments:{request_id:p,title:'Delete me'}})).json()).result;assert.equal(re.isError,true);
 assert.deepEqual((await (await f.req('/api/projects')).json()).projects.map(p=>p.id),[q]);
});
test('browser and MCP share cleanup, including safe retry after DB or R2 failures',async t=>{
 const f=await fixture(t),p=await create(f,'Old');await populate(f,p);
 f.faults.dbFailIndex=3;assert.equal((await del(f,p,'Old')).status,409);assert.ok(f.snapshot(p).files.length);
 f.faults.r2Delete=true;const response=await del(f,p,'Old');assert.equal(response.status,503);assert.ok(f.snapshot(p).objects.length);assert.equal(f.snapshot(p).version,undefined);
 assert.equal((await call(f,p,'Old')).structuredContent.storage_clean,true);verifyGone(f,p);
 const q=await create(f,'Other');await populate(f,q);f.faults.loseAck=true;assert.equal((await del(f,q,'Other')).status,200);verifyGone(f,q);
});
