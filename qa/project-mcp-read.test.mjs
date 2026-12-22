import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';

const call=async(f,name,args,extra={})=>{
 const r=await f.rpc('tools/call',{name,arguments:args},extra);
 assert.equal(r.status,200);
 return (await r.json()).result;
};
const read=(f,args,extra)=>call(f,'paper_project_read',args,extra);
const files=(f,args,extra)=>call(f,'paper_project_files',args,extra);
async function create(f,title){
 const r=await f.json('/api/projects',{title});
 assert.equal(r.status,201);
 return (await r.json()).project.id;
}
async function put(f,p,path,text,etag){
 const r=await f.req('/api/projects/'+p+'/file?path='+encodeURIComponent(path),{method:'PUT',body:text,headers:{[etag?'If-Match':'If-None-Match']:etag||'*'}});
 assert.equal(r.status,200,await r.clone().text());return r.json();
}
test('independent current source list, default main, paging, and unchanged project state',async t=>{
 const f=await fixture(t),p=await create(f,'Read only'),args={project_id:p};
 assert.deepEqual((await files(f,args)).structuredContent.files,[]);
 assert.equal((await read(f,args)).isError,true);
 await put(f,p,'main.tex','First\r\nDeuxième ligne\r\nThird');
 await put(f,p,'sections/chapter.tex','Chapter');
 await put(f,p,'figures/plot.png',new Uint8Array([0,1,2]));
 assert.equal((await f.req('/api/projects/'+p,{method:'PATCH',body:JSON.stringify({main:'main.tex'})})).status,200);
 const before=f.snapshot(p),events=f.events.length;
 const result=(await files(f,args)).structuredContent;
 assert.equal(result.project.sourceVersion,before.version);
 assert.deepEqual(result.files.map(({path,isMain,readable,type})=>({path,isMain,readable,type})),[
  {path:'figures/plot.png',isMain:false,readable:false,type:'png'},
  {path:'main.tex',isMain:true,readable:true,type:'tex'},
  {path:'sections/chapter.tex',isMain:false,readable:true,type:'tex'}
 ]);
 const first=(await read(f,{...args,line_count:2})).structuredContent;
 assert.equal(first.path,'main.tex');assert.equal(first.sourceVersion,before.version);
 assert.equal(first.text,'First\nDeuxième ligne');assert.equal(first.totalLines,3);
 assert.equal(first.firstLine,1);assert.equal(first.lastLine,2);
 assert.equal(first.etag,result.files[1].etag);
 const second=(await read(f,{...args,first_line:3})).structuredContent;
 assert.equal(second.text,'Third');assert.equal(second.lastLine,3);
 assert.equal((await read(f,{...args,path:'sections/chapter.tex'})).structuredContent.text,'Chapter');
 assert.deepEqual(f.snapshot(p),before);assert.equal(f.events.length,events);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM annotation_batches').get().n,0);
 await put(f,p,'main.tex','New version',first.etag);
 const latest=(await read(f,args)).structuredContent;
 assert.equal(latest.text,'New version');assert.equal(latest.sourceVersion,before.version+1);assert.notEqual(latest.etag,first.etag);
});
test('owner, project scope, path validation, binary rejection, and invalid line ranges',async t=>{
 const f=await fixture(t),p=await create(f,'First'),q=await create(f,'Second'),args={project_id:p};
 await put(f,p,'same.tex','First project');
 await put(f,q,'same.tex','Second project');
 await put(f,q,'private.tex','Only second');
 await put(f,p,'binary.tex',new Uint8Array([0xff,0xfe,0]));
 await put(f,p,'large.tex','x'.repeat(36001));
 for(const as of ['other','none','key']){
  assert.equal((await files(f,args,{as})).isError,true);
  assert.equal((await read(f,{...args,path:'same.tex'},{as})).isError,true);
 }
 for(const path of ['../same.tex','/same.tex','sections/../same.tex','sections\\same.tex','%2e%2e/same.tex','private.tex','binary.tex','large.tex',''])assert.equal((await read(f,{...args,path})).isError,true,path);
 for(const bad of [{first_line:0},{first_line:2},{first_line:1.5},{line_count:401},{line_count:null},{line_count:0},{extra:1}])assert.equal((await read(f,{...args,path:'same.tex',...bad})).isError,true);
 assert.equal((await read(f,{...args,path:'same.tex'})).structuredContent.text,'First project');
 assert.equal((await read(f,{project_id:q,path:'same.tex'})).structuredContent.text,'Second project');
 assert.equal((await files(f,{project_id:crypto.randomUUID()})).isError,true);
 // Even a corrupt file pointer in the database must not read other projects.
 const key=f.sql.prepare('SELECT key FROM files WHERE project=? AND path=?').get(q,'same.tex').key;
 f.sql.prepare('UPDATE files SET key=? WHERE project=? AND path=?').run(key,p,'same.tex');
 assert.equal((await read(f,{...args,path:'same.tex'})).isError,true);
});
