import {presetTexArchive} from './tex-package-presets.mjs';
import {handleAnnotations,decodeProofState,compiledPdfShape,historicalProofFiles,scheduleProofRetention,deletePrivateProject} from './annotations.mjs';
const MiB=1048576, max=24*MiB, noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const j=(o,status=200)=>Response.json(o,{status,headers:noStore});
const err=(status,message)=>j({error:message},status);
const OWNER_SCOPE='private-site-owner';
const owner=(r,e)=>e.OWNER_EMAIL&&r.headers.get('oai-authenticated-user-id')&&
 r.headers.get('oai-authenticated-user-email')?.trim().toLowerCase()===e.OWNER_EMAIL.trim().toLowerCase()?OWNER_SCOPE:null;
const id=()=>crypto.randomUUID();
const uuid='[a-f0-9-]{36}';
const pathOk=p=>typeof p==='string'&&p.length>0&&p.length<=400&&p.normalize('NFC')===p&&p.split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[\x00-\x1f\x7f\\:#?%]/.test(s));
const tex=p=>pathOk(p)&&/\.tex$/i.test(p);
const titleOk=t=>typeof t==='string'&&t.trim().length>0&&t.trim().length<=120;
const at=(db,sql,...a)=>db.prepare(sql).bind(...a);
const first=(db,s,...a)=>at(db,s,...a).first();
const all=async(db,s,...a)=>(await at(db,s,...a).all()).results;
const run=(db,s,...a)=>at(db,s,...a).run();
const project=(db,p,o)=>first(db,'SELECT * FROM projects WHERE id=? AND owner=?',p,o);
const file=(db,p,f)=>first(db,'SELECT path,key,bytes,etag,updated FROM files WHERE project=? AND path=?',p,f);
const summary=s=>({id:s.id,title:s.title,main:s.main,sourceVersion:s.sourceVersion,updated:s.updated,created:s.created,bytes:s.bytes??0,proof:s.proof??null});
const fsummary=({path,bytes,etag,updated})=>({path,bytes,etag,updated});
const latest=(db,p,path)=>path?first(db,'SELECT id,path,sourceVersion,bytes,updated FROM proofs WHERE project=? AND path=? ORDER BY sourceVersion DESC LIMIT 1',p,path):null;
const total='(SELECT COALESCE(SUM(bytes),0) FROM files WHERE project=projects.id)+(SELECT COALESCE(SUM(bytes),0) FROM proofs WHERE project=projects.id)+(SELECT COALESCE(SUM(oldBytes),0) FROM file_changes WHERE project=projects.id)';
const proofKey=(p,r,s)=>'projects/'+p+'/proofs/'+r+s;
const clean=(bucket,key,ctx)=>{const p=bucket.delete(key).catch(()=>{});ctx?.waitUntil?.(p);return p};
const expected=(r,f)=>f?r.headers.get('If-Match')?.replace(/^"|"$/g,'')===f.etag:r.headers.get('If-None-Match')==='*';
const smallJson=async r=>{try {if(+r.headers.get('content-length')>65536)return null;const b=await r.text();return b.length<=65536?JSON.parse(b):null}catch{return null}};
// Content fetched by the reader/compiler is not a browser download. Keep PDF and
// compressed bytes behind a neutral JSON URL, including when an IDM extension
// watches responses. Attachment routes are used only after an explicit click.
function fromKey(key){
 if(!key||key.length>2500||!/^[A-Za-z0-9_-]+$/.test(key))return null;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0)))}catch{return null}
}
function envelope(obj,head=false,extra={},version=null,fields=null){
 const headers={...noStore,'Content-Type':'application/json; charset=utf-8','X-Proof-Bytes':String(obj.size),...extra};
 if(head)return new Response(null,{headers});
 const encoder=new TextEncoder(), reader=(obj.body?.getReader?obj.body:new Blob([obj.body]).stream()).getReader();
 let tail=new Uint8Array();
 const stream=new ReadableStream({
  start(c){c.enqueue(encoder.encode(fields?JSON.stringify(fields).slice(0,-1)+',"bytes":"':version===null?'{"bytes":"':'{"version":'+JSON.stringify(version)+',"bytes":"'))},
  async pull(c){
   while(true){
    const {value,done}=await reader.read();
    if(done){
     if(tail.length)c.enqueue(encoder.encode(btoa(String.fromCharCode(...tail))));
     c.enqueue(encoder.encode('"}'));c.close();return;
    }
    let b=value;
    if(tail.length){b=new Uint8Array(tail.length+value.length);b.set(tail);b.set(value,tail.length)}
    const len=b.length-b.length%3;
    for(let n=0;n<len;n+=24576)c.enqueue(encoder.encode(btoa(String.fromCharCode(...b.subarray(n,Math.min(n+24576,len))))));
    tail=b.slice(len);
    if(len)return;
   }
  },
  cancel:reason=>reader.cancel(reason)
 });
 return new Response(stream,{headers});
}
function bytesResponse(obj,mime,extra={}){return new Response(obj.body,{headers:{...noStore,'Content-Type':mime,'Content-Length':String(obj.size),...extra}})}
const historicalFiles=historicalProofFiles;

// A read-only basis for older stored markup. Do not confuse a layout-equivalent
// re-upload with the publication that originally created the revision.
async function revisionBasis(db,b,pid,proofId){
 const empty=()=>j({proof:null});
 const rows='SELECT id,path,sourceVersion FROM proofs WHERE project=? AND id=?';
 const current=await first(db,rows,pid,proofId);
 if(!current)return err(404,'Proof not found');
 const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x);
 const goodId=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
 const metadata=async row=>{
  try{
   const obj=await b.get(proofKey(pid,row.id,'.json'));
   if(!obj||obj.size>2*MiB)return null;
   const m=await new Response(obj.body).json();
   return m?.id===row.id&&m.path===row.path&&m.sourceVersion===row.sourceVersion?m:null;
  }catch{return null;}
 };
 const older=row=>row?.path===current.path&&Number.isSafeInteger(row.sourceVersion)&&row.sourceVersion<current.sourceVersion;
 const done=async row=>{
  if(!older(row))return empty();
  const m=await metadata(row);
  if(!m||!hash(m.pdfHash))return empty();
  return j({proof:{id:row.id,path:row.path,sourceVersion:row.sourceVersion,pdfHash:m.pdfHash}});
 };
 const meta=await metadata(current);
 if(!meta)return empty();
 const batchId=meta.annotationRevision?.batch;
 if(batchId!==undefined){
  if(!goodId(batchId))return empty();
  const batch=await first(db,"SELECT path,baseProof,resultProof FROM annotation_batches WHERE project=? AND id=? AND status='applied'",pid,batchId);
  if(!batch||batch.path!==current.path||!goodId(batch.baseProof)||!goodId(batch.resultProof))return empty();
  const [base,result]=await Promise.all([first(db,rows,pid,batch.baseProof),first(db,rows,pid,batch.resultProof)]);
  if(!older(base)||result?.path!==current.path||result.sourceVersion<=base.sourceVersion||result.sourceVersion>current.sourceVersion)return empty();
  if(result.id!==current.id){
   const raw=await metadata(result),g=meta.proofRevision?.id;
   const sameGroup=typeof g==='string'&&g.length>0&&raw?.proofRevision?.id===g;
   const sameLayout=hash(meta.layoutHash)&&raw?.layoutHash===meta.layoutHash;
   if(raw?.annotationRevision?.batch!==batchId||!(sameGroup||sameLayout))return empty();
  }
  return done(base);
 }
 if(Object.hasOwn(meta,'diffBaseProof'))return goodId(meta.diffBaseProof)?done(await first(db,rows,pid,meta.diffBaseProof)):empty();
 const group=meta.proofRevision?.id;
 if(group!==undefined&&(typeof group!=='string'||!group||group.length>300))return empty();
 const preceding=await all(db,'SELECT id,path,sourceVersion FROM proofs WHERE project=? AND path=? AND sourceVersion<? ORDER BY sourceVersion DESC LIMIT ?',pid,current.path,current.sourceVersion,group?24:1);
 if(!group)return done(preceding[0]);
 for(const row of preceding){
  const m=await metadata(row);if(!m)return empty();
  const id=m.proofRevision?.id;
  if(id!==undefined&&(typeof id!=='string'||!id||id.length>300))return empty();
  if(id!==group)return done(row);
 }
 return empty();
}

const canCompile=env=>env.SELF_HOST_TEX===true?Promise.resolve(true):
 env.BUCKET.head('runtime/bundles/file-manifest.json').then(Boolean,()=>false);

async function openProjectRead(r,env,pid,o){
 const db=env.DB,b=env.BUCKET;
 const input=new URL(r.url).searchParams.get('path');
 if(input!==null&&!tex(input))return err(400,'Choose a valid .tex file.');
 // One read statement gives all fields and the chosen proof in a consistent
 // SQLite snapshot, without four sequential D1 round trips.
 const detail=first(db,
   "WITH owned AS (SELECT p.*, CASE WHEN f.path IS NULL THEN p.main ELSE f.path END AS chosen "+
   "FROM projects p LEFT JOIN files f ON f.project=p.id AND f.path=? WHERE p.id=? AND p.owner=?) "+
   "SELECT projects.*, "+total+" AS bytes, "+
   "(SELECT json_group_array(json_object('path',path,'bytes',bytes,'etag',etag,'updated',updated)) "+
   "FROM (SELECT path,bytes,etag,updated FROM files WHERE project=projects.id ORDER BY path)) AS filesJson, "+
   "(SELECT json_group_array(json_object('id',id,'path',path,'sourceVersion',sourceVersion,'bytes',bytes,'updated',updated)) "+
   "FROM (SELECT q.id,q.path,q.sourceVersion,q.bytes,q.updated FROM proofs q WHERE q.project=projects.id "+
   "AND q.sourceVersion=(SELECT MAX(v.sourceVersion) FROM proofs v WHERE v.project=q.project AND v.path=q.path) ORDER BY q.updated DESC)) AS proofsJson, "+
   "(SELECT json_object('path',path,'page',page,'y',y,'x',x,'zoom',zoom,'ts',ts) FROM views "+
   "WHERE project=projects.id AND path=projects.chosen LIMIT 1) AS viewJson FROM owned projects",
   input,pid,o);
 const runtime=canCompile(env);
 const row=await detail;if(!row)return err(404,'Project not found');
 const files=JSON.parse(row.filesJson),proofs=JSON.parse(row.proofsJson),view=JSON.parse(row.viewJson);
 const fields={project:summary({...row,proof:proofs.find(v=>v.path===row.main)}),files,proofs,view};
 const item=proofs.find(v=>v.path===row.chosen);
 const fallback=async()=>j({...fields,canCompile:await runtime,initialProof:null,bytes:null});
 if(!item)return fallback();
 let obj=null;
 try{
  const [metaResult,pdfResult]=await Promise.allSettled([
   b.get(proofKey(pid,item.id,'.json')),b.get(proofKey(pid,item.id,'.pdf'))
  ]);
  obj=pdfResult.status==='fulfilled'?pdfResult.value:null;
  const metadata=metaResult.status==='fulfilled'?metaResult.value:null;
  if(!metadata||!obj||obj.size<5||obj.size>max||obj.size>item.bytes||metadata.size>2*MiB){
   if(obj?.body?.cancel)await obj.body.cancel();
   if(metadata?.body?.cancel)await metadata.body.cancel();
   return fallback();
  }
  const m=await new Response(metadata.body).json();
  if(m?.id!==item.id||m.path!==item.path||m.sourceVersion!==item.sourceVersion||
     typeof m.pdfHash!=='string'||!/^[a-f0-9]{64}$/i.test(m.pdfHash)||
     !Array.isArray(m.pages)||!m.pages.length||m.pages.length>1000||
     m.pages.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>typeof v!=='number'||!(v>0&&v<20000)))){
   if(obj.body?.cancel)await obj.body.cancel();
   return fallback();
  }
  // Look at the magic bytes only; the reader verifies the stored SHA-256.
  // Do not buffer a whole PDF in the Worker while also base64-encoding it.
  const reader=(obj.body?.getReader?obj.body:new Blob([obj.body]).stream()).getReader();
  const prefix=new Uint8Array(5),parts=[];let read=0;
  try{
   while(read<5){
    const {done,value}=await reader.read();if(done)break;
    parts.push(value);const take=Math.min(5-read,value.length);prefix.set(value.subarray(0,take),read);read+=take;
   }
   if(read!==5||new TextDecoder().decode(prefix)!=='%PDF-'){await reader.cancel();return fallback()}
  }catch{await reader.cancel().catch(()=>{});return fallback()}
  const body=new ReadableStream({
   async pull(c){
    if(parts.length){c.enqueue(parts.shift());return}
    const {done,value}=await reader.read();if(done)c.close();else c.enqueue(value);
   },
   cancel:reason=>reader.cancel(reason)
  });
  return envelope({body,size:obj.size},false,{},null,{...fields,canCompile:await runtime,initialProof:m});
 }catch{
  if(obj?.body?.cancel)await obj.body.cancel().catch(()=>{});
  return fallback();
 }
}

async function fileBatch(r,db,b,ctx,pid,start){
 const len=Number(r.headers.get('content-length'));
 if(!Number.isSafeInteger(len)||len<5||len>36*MiB)return err(413,'Replacements must total 36 MiB or less.');
 let form,manifest;
 try{
  form=await r.formData();const raw=form.get('manifest');if(typeof raw!=='string'||raw.length>20000)throw Error();
  manifest=JSON.parse(raw);
 }catch{return err(400,'Invalid file batch.')}
 if(!Array.isArray(manifest)||!manifest.length||manifest.length>20)return err(400,'Replace up to 20 files at once.');
 const pending=[],paths=new Set(),now=Date.now();
 for(let i=0;i<manifest.length;i++){
  const a=manifest[i],blob=form.get('file'+i);
  if(!pathOk(a?.path)||paths.has(a.path)||!(a.etag===null||typeof a.etag==='string'&&a.etag.length<=80)||!blob||typeof blob==='string'||blob.size>max)return err(400,'Invalid file path or size in the batch.');
  paths.add(a.path);
  const old=await file(db,pid,a.path);
  if((old?.etag??null)!==a.etag)return err(409,'"'+a.path+'" changed elsewhere. The batch was not saved.');
  const etag=id(),key='projects/'+pid+'/files/'+etag;
  pending.push({path:a.path,old,etag,key,blob});
 }
 const discard=()=>Promise.all(pending.map(x=>clean(b,x.key,ctx)));
 try{for(const f of pending)await b.put(f.key,await f.blob.arrayBuffer())}
 catch{await discard();return err(503,'Could not stage the files. The batch was not saved.')}
 const next=start+pending.length, guard=id();
 let ok=false;
 try{
  const cmds=pending.map(f=>f.old
    ?at(db,'UPDATE files SET key=?,bytes=?,etag=?,updated=? WHERE project=? AND path=? AND etag=?',f.key,f.blob.size,f.etag,now,pid,f.path,f.old.etag)
    :at(db,'INSERT INTO files(project,path,key,bytes,etag,updated) VALUES(?,?,?,?,?,?)',pid,f.path,f.key,f.blob.size,f.etag,now));
  const result=await db.batch([
    at(db,'INSERT INTO annotation_commit_guard(id,valid) VALUES(?,COALESCE((SELECT sourceVersion=? FROM projects WHERE id=?),0))',guard,start,pid),
    ...cmds,
    at(db,'UPDATE annotation_commit_guard SET valid=COALESCE((SELECT sourceVersion=? FROM projects WHERE id=?),0) WHERE id=?',next,pid,guard),
    at(db,'DELETE FROM annotation_commit_guard WHERE id=?',guard),
  ]);
  ok=Array.isArray(result)&&result.length===pending.length+3&&result.every(v=>v.success!==false);
 }catch{}
 if(!ok){
  let retained=[];
  try{
   for(const f of pending)if(await first(db,'SELECT 1 AS found FROM files WHERE project=? AND key=? UNION ALL SELECT 1 AS found FROM file_changes WHERE project=? AND oldKey=? LIMIT 1',pid,f.key,pid,f.key))retained.push(f.key);
  }catch{return err(503,'Could not confirm the save. Refresh the file list first.')}
  if(retained.length!==pending.length){
   await Promise.all(pending.filter(f=>!retained.includes(f.key)).map(f=>clean(b,f.key,ctx)));
   return err(409,'Files changed elsewhere. Nothing was saved. Refresh and try again.');
  }
 }
 return j({ok:true,files:pending.length,sourceVersion:next},201);
}

export async function handleApi(r,env,ctx,importUrl=null){
 const o=importUrl?OWNER_SCOPE:owner(r,env); if(!o)return err(403,'Sign in as the site owner.');
 const u=importUrl||new URL(r.url), m=r.method, db=env.DB, b=env.BUCKET,p=u.pathname;
 if(!importUrl&&!['GET','HEAD'].includes(m)&&(r.headers.get('Origin')!==u.origin||['cross-site','same-site'].includes(r.headers.get('sec-fetch-site'))))return err(403,'Invalid request origin');
 try {
 if(p==='/api/session'&&m==='GET')return j({ok:true,name:r.headers.get('oai-authenticated-user-email'),canCompile:await canCompile(env)});
 if(p==='/api/projects'){
   if(m==='GET'){const rows=await all(db,'SELECT *, '+total+' AS bytes FROM projects WHERE owner=? ORDER BY updated DESC',o);const projects=await Promise.all(rows.map(async v=>summary({...v,proof:await latest(db,v.id,v.main)})));return j({projects,bytes:projects.reduce((n,x)=>n+x.bytes,0)})}
   if(m==='POST'){const a=await smallJson(r);if(!titleOk(a?.title))return err(400,'Enter a valid project name.');const now=Date.now(), pid=id();await run(db,'INSERT INTO projects(id,owner,title,updated,created) VALUES(?,?,?,?,?)',pid,o,a.title.trim(),now,now);return j({project:summary(await project(db,pid,o))},201)}
 }
 const match=new RegExp('^/api/projects/('+uuid+')(?:/(.+))?$').exec(p);
 if(!match)return err(404,'Request not found');
 const [,pid,tail]=match;
 if(tail==='open'&&m==='GET'&&!importUrl)return await openProjectRead(r,env,pid,o);
 if(!tail&&m==='DELETE'&&!importUrl){
   const a=await smallJson(r);
   if(!a||Object.keys(a).some(k=>k!=='confirm_title'))return err(400,'Invalid project settings');
   try{return j(await deletePrivateProject(env,pid,a.confirm_title,o))}
   catch(e){return err(e.status||500,e.status?e.message:'Unable to complete this action. Try again later.')}
 }
 const s=await project(db,pid,o);if(!s)return err(404,'Project not found');
 if(/^annotations(?:\/|$)/.test(tail??''))return handleAnnotations(r,env,ctx,pid,tail,u);
 const transport=u.searchParams.has('key');
 const fpath=transport?fromKey(u.searchParams.get('key')):u.searchParams.get('path');
 if(tail==='compile-status'&&m==='GET'&&!importUrl){
   if(!tex(fpath))return err(400,'Choose a manuscript');
   const state=await first(db,'SELECT p.sourceVersion,q.id AS proofId,q.sourceVersion AS proofVersion FROM projects p LEFT JOIN proofs q ON q.id=(SELECT id FROM proofs WHERE project=p.id AND path=? ORDER BY sourceVersion DESC LIMIT 1) WHERE p.id=? AND p.owner=?',fpath,pid,o);
   return state?j(state):err(404,'Project not found');
 }
 if(!tail&&m==='GET'){
   const files=(await all(db,'SELECT path,bytes,etag,updated FROM files WHERE project=? ORDER BY path',pid));
   const proofs=await all(db,'SELECT id,path,sourceVersion,bytes,updated FROM proofs p WHERE project=? AND sourceVersion=(SELECT MAX(sourceVersion) FROM proofs WHERE project=p.project AND path=p.path) ORDER BY updated DESC',pid);
   const view=fpath?await first(db,'SELECT path,page,y,x,zoom,ts FROM views WHERE project=? AND path=?',pid,fpath):await first(db,'SELECT path,page,y,x,zoom,ts FROM views WHERE project=? ORDER BY ts DESC LIMIT 1',pid);
   const bytes=(await first(db,'SELECT '+total+' AS bytes FROM projects WHERE id=?',pid)).bytes;
   return j({project:summary({...s,bytes,proof:proofs.find(v=>v.path===s.main)}),files,proofs,view});
 }
 if(!tail&&m==='PATCH'){
   const a=await smallJson(r);if(!a||Object.keys(a).some(k=>k!=='title'&&k!=='main')||('title'in a&&!titleOk(a.title))||('main'in a&&!tex(a.main)))return err(400,'Invalid project settings');
   const changed=await run(db,'UPDATE projects SET title=COALESCE(?,title),main=COALESCE(?,main),updated=? WHERE id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM files WHERE project=? AND path=?))',a.title?.trim()??null,a.main??null,Date.now(),pid,a.main??null,pid,a.main??null);
   if(!changed.meta.changes)return err(409,'Select an uploaded .tex file');
   return j({project:summary(await project(db,pid,o))});
 }
 if(tail==='revisions'&&m==='GET'&&!importUrl){
   if(!s.main)return j({path:null,entries:[],next:null});
   const raw=u.searchParams.get('before'), before=raw==null?Number.MAX_SAFE_INTEGER:Number(raw);
   if(!Number.isSafeInteger(before)||before<1)return err(400,'Invalid revision cursor');
   const rows=await all(db,'SELECT id,sourceVersion,updated FROM proofs WHERE project=? AND path=? AND sourceVersion<? ORDER BY sourceVersion DESC LIMIT 12',pid,s.main,before);
   const entries=[],seen=new Set();
   for(const r of rows){
    const obj=await b.get(proofKey(pid,r.id,'.json'));if(!obj)continue;
    const m=await new Response(obj.body).json(),text=m.diff?.length||0, marks=Array.isArray(m.attachmentDiff)?m.attachmentDiff:[], notes=Number(m.annotationRevision?.count)||0;
    if(!(text||marks.length||notes))continue;
    const key=m.annotationRevision?.batch||m.proofRevision?.id||'legacy:'+r.id;
    if(typeof key!=='string'||seen.has(key))continue;seen.add(key);
    entries.push({id:r.id,key,updated:r.updated,sourceVersion:r.sourceVersion,text,notes,files:new Set(marks.map(x=>x.path)).size,references:marks.length});
   }
   return j({path:s.main,entries,next:rows.length===12?rows.at(-1).sourceVersion:null});
 }
 if(tail==='file-batch'&&m==='POST'&&!importUrl)return await fileBatch(r,db,b,ctx,pid,s.sourceVersion);
 if(tail==='proof-sources'&&m==='GET'&&!importUrl){
   const proof=u.searchParams.get('proof');
   if(!new RegExp('^'+uuid+'$').test(proof??''))return err(400,'Invalid proof version');
   const archive=await historicalFiles(db,pid,o,proof);
   if(!archive)return err(404,'This proof lacks a complete recoverable source snapshot');
   if(!transport)return j({sourceVersion:archive.sourceVersion,files:[...archive.index.values()].map(fsummary)});
   const f=fpath&&archive.index.get(fpath);if(!f)return err(404,'File not found in this proof');
   const obj=await b.get(f.key);if(!obj)return err(404,'Historical source file not retained');
   return envelope(obj,false,{},f.etag);
 }
 if(tail==='file'){
   if(!pathOk(fpath))return err(400,'Invalid file path.');
   const f=await file(db,pid,fpath);
   if(m==='GET'||m==='HEAD'){if(!f)return err(404,'File not found');const obj=await (m==='HEAD'?b.head(f.key):b.get(f.key));if(!obj)return err(404,'File not found');return transport?envelope(obj,m==='HEAD',{'X-Proof-File-Version':f.etag},f.etag):bytesResponse(m==='HEAD'?{size:obj.size,body:null}:obj,'application/octet-stream',{ETag:'"'+f.etag+'"','Content-Disposition':'attachment'});}
   if(!['PUT','DELETE'].includes(m))return err(405,'Unsupported action');
   if(!expected(r,f))return err(412,'File changed. Refresh and try again.');
   if(m==='DELETE'){
     if(!f)return err(404,'File not found');
     const deleted=await run(db,'DELETE FROM files WHERE project=? AND path=? AND etag=? AND NOT EXISTS(SELECT 1 FROM projects WHERE id=? AND main=?)',pid,fpath,f.etag,pid,fpath);
     if(!deleted.meta.changes)return err(409,'The file changed or is still the main manuscript');
     // The immutable object remains referenced by the proof source history.
     return j({ok:true,sourceVersion:(await project(db,pid,o)).sourceVersion});
   }
   const length=Number(r.headers.get('content-length'));if(!r.body||!Number.isSafeInteger(length)||length<0||length>max)return err(413,'Files must be 24 MiB or smaller.');
   const blob=await r.arrayBuffer();if(blob.byteLength!==length)return err(400,'File size mismatch');
   const etag=id(),key='projects/'+pid+'/files/'+etag,now=Date.now();
   await b.put(key,blob);
   let changed;
   try{changed=f?await run(db,'UPDATE files SET key=?,bytes=?,etag=?,updated=? WHERE project=? AND path=? AND etag=?',key,length,etag,now,pid,fpath,f.etag):await run(db,'INSERT OR IGNORE INTO files(project,path,key,bytes,etag,updated) VALUES(?,?,?,?,?,?)',pid,fpath,key,length,etag,now)}
   catch(e){await clean(b,key,ctx);throw e}
   if(!changed.meta.changes){await clean(b,key,ctx);return err(412,'File changed. Refresh and try again.')}
   // Do not remove the former file version: a previous proof may still reference it.
   return j({file:fsummary({path:fpath,bytes:length,etag,updated:now}),sourceVersion:(await project(db,pid,o)).sourceVersion});
 }
 if(tail==='view'&&m==='PATCH'){
   const a=await smallJson(r);
   if(!tex(a?.path)||!Number.isSafeInteger(a.page)||a.page<1||a.page>5000||![a.x,a.y].every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<100000)||!['number','string'].includes(typeof a.zoom)||String(a.zoom).length>20||!Number.isSafeInteger(a.ts)||a.ts<=0||a.ts>Date.now()+300000)return err(400,'Invalid reading position');
   if(!await file(db,pid,a.path))return err(404,'Manuscript not found');
   await run(db,'INSERT INTO views(project,path,page,y,x,zoom,ts) VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,path) DO UPDATE SET page=excluded.page,y=excluded.y,x=excluded.x,zoom=excluded.zoom,ts=excluded.ts WHERE excluded.ts>=views.ts',pid,a.path,a.page,a.y,a.x,String(a.zoom),a.ts);
   return j({ok:true});
 }
 if(tail==='proof'&&m==='POST'){
   const length=+r.headers.get('content-length');
   if(!length||length>max+MiB+600*1024)return err(413,'Proof too large');
   let form,meta,state;
   try{form=await r.formData();const raw=form.get('meta');if(typeof raw!=='string'||raw.length>MiB)return err(400,'Invalid proof description');meta=JSON.parse(raw)}catch{return err(400,'Invalid proof data')}
   if(importUrl&&form.has('state'))return err(403,'Only the signed-in owner can save compilation state');
   try{state=decodeProofState(form)}catch{return err(400,'Invalid compilation state')}
   const pdf=form.get('pdf'), path=form.get('path')??meta?.path, ver=Number(form.get('sourceVersion')??meta?.sourceVersion);
   if(!tex(path)||!Number.isSafeInteger(ver)||ver!==s.sourceVersion||!await file(db,pid,path))return err(409,'Files changed. Recompile to continue.');
   if(!pdf||typeof pdf==='string'||pdf.size<5||pdf.size>max||await pdf.slice(0,5).text()!=='%PDF-'||!Array.isArray(meta?.pages)||!meta.pages.length||meta.pages.length>1000||meta.pages.some(x=>!Array.isArray(x)||x.length!==2||x.some(v=>!(typeof v==='number'&&v>0&&v<20000))))return err(400,'Invalid proof PDF');
   const prev=await latest(db,pid,path);if(prev?.sourceVersion===ver)return j({proof:prev});
   const rid=id(),updated=Date.now(), pdfBytes=await pdf.arrayBuffer();
   if((state||meta.layoutHash||meta.layoutEngine)&&!compiledPdfShape(pdfBytes))return err(400,'Incomplete PDF. Compilation state was not saved.');
   const pdfHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',pdfBytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
   const obj={...meta,id:rid,path,sourceVersion:ver,updated,pdfHash};
   delete obj.state;
   const metaBytes=new TextEncoder().encode(JSON.stringify(obj));
   const pdfKey=proofKey(pid,rid,'.pdf'), jsonKey=proofKey(pid,rid,'.json'), stateKey=proofKey(pid,rid,'.state'), bytes=pdf.size+metaBytes.length+(state?.byteLength??0);
   const cleanKeys=()=>Promise.all([pdfKey,jsonKey,...(state?[stateKey]:[])].map(key=>clean(b,key,ctx)));
   let inserted,attempted=false;
   try{
     await b.put(pdfKey,pdfBytes);await b.put(jsonKey,metaBytes);if(state)await b.put(stateKey,state);
     attempted=true;
     inserted=await run(db,'INSERT OR IGNORE INTO proofs(id,project,path,sourceVersion,bytes,updated) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND sourceVersion=?) AND EXISTS(SELECT 1 FROM files WHERE project=? AND path=?)',rid,pid,path,ver,bytes,updated,pid,ver,pid,path);
   }catch(e){
     // If D1 committed but its acknowledgement was lost, preserve all the
     // objects. If D1 is unreachable, leave the unique keys alone until known.
     if(attempted){
       const saved=await first(db,'SELECT id,path,sourceVersion,bytes,updated FROM proofs WHERE project=? AND id=?',pid,rid);
       if(saved)return j({proof:saved},201);
     }
     await cleanKeys();throw e;
   }
   if(!inserted.meta.changes){
     await cleanKeys();
     const a=await latest(db,pid,path);return a?.sourceVersion===ver?j({proof:a}):err(409,'Files changed. Recompile to continue.');
   }
   if(!importUrl)scheduleProofRetention(env,ctx,pid,path,meta);
   return j({proof:{id:rid,path,sourceVersion:ver,bytes,updated}},201);
 }
 const basis=new RegExp('^proof/('+uuid+')/basis$').exec(tail??'');
 if(basis&&m==='GET'&&!importUrl)return revisionBasis(db,b,pid,basis[1]);
 const stateView=new RegExp('^proof/('+uuid+')/state$').exec(tail??'');
 if(stateView&&m==='GET'&&!importUrl){
   const rid=stateView[1];
   if(!await first(db,'SELECT id FROM proofs WHERE project=? AND id=?',pid,rid))return err(404,'Compilation state not found');
   const obj=await b.get(proofKey(pid,rid,'.state'));
   return obj?bytesResponse(obj,'application/json; charset=utf-8'):err(404,'Compilation state not found');
 }
 const preview=new RegExp('^proof/('+uuid+')/content$').exec(tail??'');
 if(preview&&['GET','HEAD'].includes(m)){
   const rid=preview[1];
   if(!await first(db,'SELECT id FROM proofs WHERE project=? AND id=?',pid,rid))return err(404,'Proof not found');
   const a=await b.get(proofKey(pid,rid,'.pdf'));if(!a)return err(404,'Proof not found');
   return envelope(a,m==='HEAD');
 }
 const pm=new RegExp('^proof/('+uuid+')(\\.(?:pdf|json))$').exec(tail??'');
 if(pm&&['GET','HEAD'].includes(m)){
   const [,rid,ext]=pm;
   if(!await first(db,'SELECT id FROM proofs WHERE project=? AND id=?',pid,rid))return err(404,'Proof not found');
   const a=await b.get(proofKey(pid,rid,ext));if(!a)return err(404,'Proof not found');
   return bytesResponse(m==='HEAD'?{size:a.size,body:null}:a,ext==='.pdf'?'application/pdf':'application/json; charset=utf-8',ext==='.pdf'?{'Content-Disposition':'attachment; filename="proof.pdf"'}:{});
 }
 return err(404,'Request not found');
 }catch{return err(500,'Unable to complete this action. Try again later.')}
}
// This namespace is immutable for this exact bundled engine release and TeX
// Live year. Never proxy user URLs, paper data, or an unversioned CTAN fallback.
const texPackageRoot='runtime/package-cache/tl2026-0cc2592f50103429/v1/';
const texPackageLimit=8*MiB;
async function readTexArchive(response){
 if(!response.ok||!response.body||Number(response.headers.get('Content-Length'))>texPackageLimit)return null;
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   size+=value.length;if(size>texPackageLimit){await reader.cancel();return null}chunks.push(value);}
 }finally{reader.releaseLock()}
 if(size<6)return null;
 const data=new Uint8Array(size);let n=0;
 for(const c of chunks){data.set(c,n);n+=c.length}
 return [253,55,122,88,90,0].every((v,i)=>data[i]===v)?data:null;
}
async function handleTexPackage(r,env){
 if(!owner(r,env))return err(403,'Sign in as the site owner.');
 if(!['GET','POST'].includes(r.method))return err(405,'Unsupported action');
 const u=new URL(r.url),m=/^\/engine\/packages\/api\/texlive\/([a-zA-Z0-9][a-zA-Z0-9._+-]{0,79})$/.exec(u.pathname);
 if(!m||m[1].includes('..')||[...u.searchParams.keys()].some(k=>k!=='tlYear')||
   (u.searchParams.has('tlYear')&&u.searchParams.get('tlYear')!=='2026'))return err(404,'Only pinned TeX Live 2026 packages are supported');
 const name=m[1],key=texPackageRoot+name+'.xz',headers={'Cache-Control':'private, max-age=31536000, immutable'};
 const preset=presetTexArchive(name);
 if(r.method==='POST'&&(r.headers.get('Origin')!==u.origin||r.headers.get('Content-Type')!=='application/x-xz'))return err(405,'Unsupported action');
 if(preset)return r.method==='POST'?err(409,'Preset packages cannot be overwritten'):envelope({size:preset.byteLength,body:preset},false,headers);
 let stage='cache-read';
 try{
  let obj=await env.BUCKET.get(key);
  if(!obj){
   stage=r.method==='POST'?'owner-browser-package':'upstream-fetch';
   const upstream=r.method==='POST'?new Response(r.body,{headers:{'Content-Length':r.headers.get('Content-Length')||'0'}}):await fetch('https://packages.siglum.org/api/texlive/'+encodeURIComponent(name)+'?tlYear=2026',
    {redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/x-xz'}});
   if(upstream.status===404)return err(404,'Package unavailable in TeX Live 2026: '+name);
   stage='archive-validation';
   const data=await readTexArchive(upstream);
   if(!data)return err(502,'Package unavailable or size limit exceeded');
   // First successful archive wins, including when two browsers request it
   // concurrently. Read the winner back; never update a pinned package.
   const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(x=>x.toString(16).padStart(2,'0')).join('');
   stage='cache-write';
   await env.BUCKET.put(key,data,{onlyIf:{etagDoesNotMatch:'*'},customMetadata:{sha256:sha,texLiveYear:'2026'}});
   stage='cache-readback';
   obj=await env.BUCKET.get(key);
  }
  if(!obj||obj.size>texPackageLimit)return err(502,'Package cache temporarily unavailable');
  return envelope(obj,false,headers);
 }catch(e){console.warn('TeX package '+name+' '+stage+': '+String(e?.message??e));return err(502,'Package download unavailable. Try again.')}
}
const runtimeTypes={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm','.gz':'application/octet-stream','.data':'application/octet-stream','.bundle':'application/octet-stream','.txt':'text/plain'};
const runtimeType=p=>pathOk(p)?runtimeTypes[p.slice(p.lastIndexOf('.'))]:null;
export async function handleEngineAsset(r,env){
 if(new URL(r.url).pathname.startsWith('/engine/packages/'))return handleTexPackage(r,env);
 if(!owner(r,env))return err(403,'Sign in as the site owner.');
 if(!['GET','HEAD'].includes(r.method))return err(405,'Unsupported action');
 const u=new URL(r.url),wrapped=u.pathname==='/engine/bytes';
 let p;
 try{p=wrapped?fromKey(u.searchParams.get('key')):decodeURIComponent(u.pathname.slice('/engine/'.length))}catch{return err(400,'Invalid asset path')}
 const t=runtimeType(p);if(!t)return err(404,'Compilation asset not found');
 // Avoid ever serving raw compressed data or the binary TeX WASM directly to a browser.
 const binary=t==='application/octet-stream'||t==='application/wasm';
 if(binary&&!wrapped)return err(404,'Use the built-in compiler to fetch assets');
 try{
  const obj=r.method==='HEAD'?await env.BUCKET.head('runtime/'+p):await env.BUCKET.get('runtime/'+p);
  return obj?(wrapped?envelope(obj,r.method==='HEAD',{'Cache-Control':'private, max-age=86400'}):bytesResponse(obj,t)):err(404,'Compilation asset not found')
 }catch{return err(500,'Compilation asset unavailable')}
}
async function secretMatches(a,b){
 if(!a||!b||a.length>200||b.length<24)return false;
 const e=new TextEncoder(), digest=async x=>new Uint8Array(await crypto.subtle.digest('SHA-256',e.encode(x)));
 const [x,y]=await Promise.all([digest(a),digest(b)]);let n=0;for(let i=0;i<x.length;i++)n|=x[i]^y[i];return n===0;
}
export async function handleService(r,env){
 const u=new URL(r.url);
 if(!await secretMatches(r.headers.get('X-Proof-Key'),env.PROOF_SERVICE_KEY))return err(403,'Access denied');
 // Native Sites validates service access before dispatch; the additional secret
 // narrows it to the owner's controlled import. This is not a browser identity.
 if(u.pathname.startsWith('/internal/import/projects')){
   const rest=u.pathname.slice('/internal/import'.length);
   const m=r.method, base=new RegExp('^/projects(?:/'+uuid+')?$');
   const filePath=new RegExp('^/projects/'+uuid+'/file$');
   const proofPath=new RegExp('^/projects/'+uuid+'/proof(?:/'+uuid+'(?:/content|\\.json))?$');
   const safe=base.test(rest)&&['GET','POST','PATCH'].includes(m)||
     filePath.test(rest)&&(m==='GET'&&u.searchParams.has('key')||m==='PUT'&&r.headers.get('If-None-Match')==='*')||
     proofPath.test(rest)&&['GET','POST'].includes(m);
   if(!safe)return err(403,'This action requires a browser');
   u.pathname='/api'+rest;return handleApi(r,env,undefined,u);
 }
 if(!['PUT','HEAD'].includes(r.method)||u.pathname!=='/internal/runtime')return err(403,'Access denied');
 const p=u.searchParams.get('path'),n=+r.headers.get('content-length');
 if(r.method==='HEAD'){
   if(!runtimeType(p))return err(400,'Invalid compilation asset');
   const obj=await env.BUCKET.head('runtime/'+p);
   const sum=obj?.checksums?.sha256;
   const stamp=sum?Array.from(new Uint8Array(sum),x=>x.toString(16).padStart(2,'0')).join(''):'';
   return new Response(null,{status:obj?200:404,headers:{...noStore,'X-Proof-Bytes':String(obj?.size??0),...(stamp?{'X-Proof-SHA256':stamp}:{})}});
 }
 if(!runtimeType(p)||!r.body||!n||n>96*MiB)return err(400,'Invalid compilation asset');
 // An independent installer may only populate absent, checksum-verified assets.
 // Preserve the original owner maintenance path and contract.
 if(r.headers.get('X-Proof-Install-Only')==='1'){
   const digest=r.headers.get('X-Proof-SHA256');
   if(!/^[a-f0-9]{64}$/.test(digest||''))return err(400,'SHA-256 required');
   try{
     const obj=await env.BUCKET.put('runtime/'+p,r.body,{sha256:digest,onlyIf:{etagDoesNotMatch:'*'}});
     if(!obj)return err(412,'Compilation asset already exists');
     return j({ok:true,bytes:obj.size,sha256:digest});
   }catch{return err(422,'Could not verify or save the compilation asset')}
 }
 try{const obj=await env.BUCKET.put('runtime/'+p,r.body);return j({ok:true,bytes:obj.size})}catch{return err(500,'Could not save the compilation asset')}
}

