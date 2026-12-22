import {reviseText} from '../client/review-patch.mjs';

const reviewScope='private-site-owner', reviewLimit=24*1048576;
const rUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const rPath=p=>typeof p==='string'&&p.length>0&&p.length<=400&&p.normalize('NFC')===p&&p.split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[\x00-\x1f\x7f\\:#?%]/.test(s));
const rTex=p=>rPath(p)&&/\.tex$/i.test(p);
const rEditable=p=>rPath(p)&&/\.(?:tex|bib|sty|cls|bst|bbl|cfg|def|bbx|cbx|txt|csv|md)$/i.test(p);
const rEnc=new TextEncoder();
const rDec=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const rAt=(db,s,...a)=>db.prepare(s).bind(...a);
const rOne=(x,s,...a)=>rAt(x.db,s,...a).first();
const rAll=async(x,s,...a)=>(await rAt(x.db,s,...a).all()).results;
const rRun=(x,s,...a)=>rAt(x.db,s,...a).run();
const rNow=()=>Date.now();
const rId=()=>crypto.randomUUID();
const rOk=(o,status=200)=>Response.json(o,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
class ReviewError extends Error{constructor(status,msg){super(msg);this.status=status}}
const rFail=(status,msg)=>{throw new ReviewError(status,msg)};
const rJson=async(r,cap=150000)=>{
 if(Number(r.headers.get('content-length'))>cap)rFail(413,'Shorten the annotation or patch and try again.');
 const b=await r.text();if(rEnc.encode(b).byteLength>cap)rFail(413,'Shorten the annotation or patch and try again.');
 try{return JSON.parse(b)}catch{return rFail(400,'Invalid handoff format.')}
};
const rHashes=async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(n=>n.toString(16).padStart(2,'0')).join('');
export function compiledPdfShape(bytes){
 const b=new Uint8Array(bytes), dec=new TextDecoder('windows-1252');
 const tail=dec.decode(b.subarray(Math.max(0,b.length-4096)));
 const end=/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
 if(!end)return false;
 const at=Number(end[1]);
 return Number.isSafeInteger(at)&&at>=8&&at<b.length-16&&/^(?:xref(?:\r?\n|\s)|\d+\s+\d+\s+obj\b)/.test(dec.decode(b.subarray(at,at+80)));
}
// Previous LaTeX outputs are an optional, bounded hint, never a source file.
export function decodeProofState(form){
 if(!form.has('state'))return null;
 const raw=form.get('state'), cap=600*1024;
 if(form.getAll('state').length!==1||typeof raw!=='string'||raw.length>cap||rEnc.encode(raw).length>cap)throw Error('Invalid compiler state');
 const state=JSON.parse(raw), fields=['engine','runtime','preamble','files'];
 if(!state||typeof state!=='object'||Array.isArray(state)||Object.keys(state).length!==fields.length||fields.some(k=>!Object.hasOwn(state,k))||
    state.engine!=='pdflatex'||![state.runtime,state.preamble].every(v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v))||
    !state.files||typeof state.files!=='object'||Array.isArray(state.files))throw Error('Invalid compiler state');
 const entries=Object.entries(state.files);
 if(entries.length>256)throw Error('Too many compiler state files');
 for(const [key,value] of entries){
  const virtual=key.startsWith('@/'),file=virtual?key.slice(2):key;
  if(!rPath(file)||file.startsWith('@')||virtual&&(!/\.aux$/i.test(file)||/^(?:texlive(?:[-_]?\d+)?|dev|sys|proc|tmp|usr|etc)(?:\/|$)/i.test(file))||!/(?:\.(?:aux|toc|lof|lot|out|nav|snm|bbl|blg)|-blx\.bib)$/i.test(file)||
     typeof value!=='string'||value.includes('\x00'))throw Error('Invalid compiler auxiliary file');
 }
 return rEnc.encode(raw);
}
const rProofKey=(p,l,d)=>'projects/'+p+'/proofs/'+l+d;
// Reconstruct an immutable source map in one statement: the first change after
// the requested revision holds each changed path's old object (or no object).
export async function historicalProofFiles(db,pid,ownerId,proofId){
 const rows=(await db.prepare(
  "WITH bounds AS (SELECT p.sourceVersion AS latest,q.sourceVersion AS target FROM projects p "+
  "JOIN proofs q ON q.project=p.id WHERE p.id=? AND p.owner=? AND q.id=?), "+
  "valid AS (SELECT * FROM bounds b WHERE b.latest>=b.target AND b.latest-b.target="+
  "(SELECT COUNT(*) FROM file_changes WHERE project=? AND version>b.target AND version<=b.latest)), "+
  "first_changes AS (SELECT c.path,MIN(c.version) AS version FROM file_changes c,valid v "+
  "WHERE c.project=? AND c.version>v.target AND c.version<=v.latest GROUP BY c.path), "+
  "snapshot AS (SELECT c.path,c.oldKey AS key,c.oldBytes AS bytes,c.oldEtag AS etag,c.oldUpdated AS updated "+
  "FROM first_changes n JOIN file_changes c ON c.project=? AND c.version=n.version WHERE c.oldKey IS NOT NULL "+
  "UNION ALL SELECT f.path,f.key,f.bytes,f.etag,f.updated FROM files f,valid "+
  "WHERE f.project=? AND NOT EXISTS(SELECT 1 FROM first_changes n WHERE n.path=f.path)) "+
  "SELECT v.target AS sourceVersion,s.path,s.key,s.bytes,s.etag,s.updated FROM valid v LEFT JOIN snapshot s ON 1=1 ORDER BY s.path"
 ).bind(pid,ownerId,proofId,pid,pid,pid,pid).all()).results;
 if(!rows.length||!Number.isSafeInteger(rows[0].sourceVersion))return null;
 return {sourceVersion:rows[0].sourceVersion,index:new Map(rows.filter(r=>r.path).map(({sourceVersion,...row})=>[row.path,row]))};
}
function archiveLayout(meta){
 return typeof meta?.layoutHash==='string'&&/^[a-f0-9]{64}$/i.test(meta.layoutHash)&&
   typeof meta.layoutEngine==='string'&&meta.layoutEngine.trim().length>0&&meta.layoutEngine.length<=256&&!/[\x00-\x1f\x7f]/.test(meta.layoutEngine);
}
function visibleRevision(meta,rid){
 if(!(meta?.diff?.length||meta?.attachmentDiff?.length||Number(meta?.annotationRevision?.count)>0))return null;
 return meta.annotationRevision?.batch||meta.proofRevision?.id||rid;
}
async function trimProofPdfs(env,pid,path){
 const x={db:env.DB,bucket:env.BUCKET};
 // Normal rolling operation only needs the nearby retention boundary. Never
 // discard distant versions just because a bounded sweep didn't see them.
 const rows=await rAll(x,'SELECT id,bytes FROM proofs WHERE project=? AND path=? ORDER BY sourceVersion DESC LIMIT 16',pid,path);
 if(rows.length<2)return;
 const kept=new Set(), checked=new Map();let heads=56, deleted=0, newestNoteBase=null, newestRuntime=null;
 for(let i=0;i<rows.length;i++){
  const row=rows[i], prefix=rProofKey(pid,row.id,'');
  const record=await x.bucket.get(prefix+'.json');
  // An unknown revision can be more recent than the ones below us.
  if(!record)return;
  let meta;try{meta=await new Response(record.body).json()}catch{return}
  if(i===0){if(!archiveLayout(meta))return;newestRuntime=meta.layoutEngine;}
  const revision=visibleRevision(meta,row.id);
  // A just-applied annotation opens the exact original selection. Normally
  // this PDF is already a recent revision; retain at most one extra base if it
  // is the initial proof or a same-revision duplicate and thus outside the five.
  if(i===0&&rUuid(meta.annotationRevision?.batch)){
   const batch=await rBatch(x,pid,meta.annotationRevision.batch);
   if(batch?.status==='applied'&&batch.path===path)newestNoteBase=batch.baseProof;
  }
  if(i===0||(revision&&!kept.has(revision)&&kept.size<5)){
   if(revision)kept.add(revision);
   continue;
  }
  if(row.id===newestNoteBase)continue;
  if(!archiveLayout(meta)||meta.layoutEngine!==newestRuntime)continue;
  const snapshot=await historicalProofFiles(x.db,pid,reviewScope,row.id);
  if(!snapshot?.index.has(path)||[...snapshot.index.values()].filter(f=>!checked.has(f.key)).length>heads)continue;
  const state=await x.bucket.head(prefix+'.state'), remainder=record.size+(state?.size??0);
  if(row.bytes===remainder)continue;
  // This also checks retained current files: after a change the old keys live
  // in file_changes, and must not be pruned together with the PDF.
  let recoverable=true;
  for(const file of snapshot.index.values()){
   if(!file.key?.startsWith('projects/'+pid+'/files/')||!Number.isSafeInteger(file.bytes)){
    recoverable=false;break;
   }
   if(!checked.has(file.key)){heads--;checked.set(file.key,(await x.bucket.head(file.key))?.size??-1)}
   if(checked.get(file.key)!==file.bytes){recoverable=false;break;}
  }
  if(!recoverable)continue;
  await x.bucket.delete(prefix+'.pdf');
  await rRun(x,'UPDATE proofs SET bytes=? WHERE project=? AND id=? AND bytes>?',remainder,pid,row.id,remainder);
  if(++deleted>=3||heads<=0)break;
 }
}
export function scheduleProofRetention(env,ctx,pid,path,meta){
 if(!ctx?.waitUntil||!archiveLayout(meta))return;
 ctx.waitUntil(trimProofPdfs(env,pid,path).catch(()=>{}));
}
const rProject=(x,p)=>rOne(x,'SELECT * FROM projects WHERE id=? AND owner=?',p,reviewScope);
const rFile=(x,p,f)=>rOne(x,'SELECT * FROM files WHERE project=? AND path=?',p,f);
const rProof=(x,p,id)=>rOne(x,'SELECT * FROM proofs WHERE project=? AND id=?',p,id);
const rBatch=(x,p,id)=>rOne(x,'SELECT * FROM annotation_batches WHERE project=? AND id=?',p,id);
const rOpen=(x,p,path)=>rOne(x,"SELECT * FROM annotation_batches WHERE project=? AND path=? AND status<>'applied'",p,path);
const rPrior=(x,p,path)=>rOne(x,'SELECT * FROM proofs WHERE project=? AND path=? ORDER BY sourceVersion DESC LIMIT 1',p,path);
function reviewPublic(b,notes=true){
 if(!b)return null;
 const list=JSON.parse(b.notes);
 return {id:b.id,path:b.path,status:b.status,stamp:b.stamp,baseVersion:b.baseVersion,baseProof:b.baseProof,resultProof:b.resultProof,
   updated:b.updated,count:list.length,...notes?{notes:list.filter(n=>!n.deleted),error:b.status==='applied'?null:b.error}:{}};
}
function rStamp(b,s){
 if(!b)rFail(404,'Annotation batch not found.');
 if(!Number.isSafeInteger(s)||s!==b.stamp)rFail(409,'Notes changed elsewhere. Refresh and try again.');
}
const rText=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max&&!/\x00/.test(v);
const rCount=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
async function readNotes(x,p,path){
 if(!rTex(path))rFail(400,'Choose a manuscript.');
 const active=await rOpen(x,p,path);
 const history=await rAll(x,"SELECT id, path, stamp, status, notes, baseVersion, baseProof, resultProof, updated FROM annotation_batches WHERE project=? AND path=? AND status='applied' ORDER BY updated DESC LIMIT 8",p,path);
 return {active:reviewPublic(active),history:history.map(b=>reviewPublic(b,false))};
}
// Keyset by immutable publication order, not the latest edit timestamp.
const archivePageSize=12;
function archiveCursor(pid,path,t,id){
 const bytes=rEnc.encode(JSON.stringify([1,pid,path,t,id]));
 return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function archiveBoundary(pid,path,token){
 if(token===null)return [null,null];
 try{
  if(!/^[A-Za-z0-9_-]{1,3400}$/.test(token))throw Error();
  const bytes=Uint8Array.from(atob(token.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const a=JSON.parse(rDec.decode(bytes));
  if(!Array.isArray(a)||a.length!==5||a[0]!==1||a[1]!==pid||a[2]!==path||!rCount(a[3],0,Number.MAX_SAFE_INTEGER)||!rUuid(a[4]))throw Error();
  return a.slice(3);
 }catch{rFail(400,'Invalid archive page. Start from the first page.')}
}
async function readArchive(x,p,path,token){
 if(!rTex(path))rFail(400,'Choose a manuscript.');
 const [at,id]=archiveBoundary(p,path,token);
 const rows=await rAll(x,
   "WITH eligible AS (SELECT b.*, COALESCE(p.updated,b.created) AS appliedAt FROM annotation_batches b "+
   "LEFT JOIN proofs p ON p.project=b.project AND p.id=b.resultProof AND p.path=b.path "+
   "WHERE b.project=? AND b.path=? AND b.status='applied' "+
   "AND EXISTS(SELECT 1 FROM json_each(b.notes) n WHERE NOT COALESCE(json_extract(n.value,'$.deleted'),0))) "+
   "SELECT * FROM eligible WHERE ? IS NULL OR appliedAt<? OR (appliedAt=? AND id<?) ORDER BY appliedAt DESC,id DESC LIMIT ?",
   p,path,at,at,at,id,archivePageSize+1);
 const page=rows.slice(0,archivePageSize),last=page.at(-1);
 return {batches:page.map(b=>({...reviewPublic(b),appliedAt:b.appliedAt})),
   next:rows.length>archivePageSize?archiveCursor(p,path,last.appliedAt,last.id):null};
}
async function addNote(x,p,a){
 if(!rTex(a?.path)||!rUuid(a?.proof)||!rUuid(a?.noteId)||!rText(a.quote,1,4000)||!rText(a.note,1,2600)||
    !rCount(a.first,1,1000)||!rCount(a.last,a.first,Math.min(a.first+5,1000))||
    !Array.isArray(a.rects)||!a.rects.length||a.rects.length>120||
    a.rects.some(z=>!Array.isArray(z)||z.length!==5||!rCount(z[0],a.first,a.last)||z.slice(1).some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1)||z[3]<=0||z[4]<=0||z[1]+z[3]>1.001||z[2]+z[4]>1.001))
    rFail(400,'The selection is too long or its position is invalid. Annotate shorter passages.');
 const proof=await rProof(x,p,a.proof);
 if(!proof||proof.path!==a.path)rFail(409,'The selection belongs to a different manuscript. Refresh the proof.');
 const meta=await x.bucket.get(rProofKey(p,proof.id,'.json'));
 if(!meta||a.last>(await new Response(meta.body).json()).pages.length)rFail(400,'Invalid proof page in the selection.');
 const stamp=rNow(), id=rId();
 const row={id:a.noteId,proof:a.proof,first:a.first,last:a.last,quote:a.quote.trim(),text:a.note.trim(),rects:a.rects,created:stamp};
 const first=await rRun(x,"INSERT OR IGNORE INTO annotation_batches(id,project,path,status,notes,created,updated) VALUES(?,?,?,'draft',?,?,?)",id,p,a.path,JSON.stringify([row]),stamp,stamp);
 if(first.meta.changes)return {batch:reviewPublic(await rBatch(x,p,id))};
 // Adding is append-only; another tab can add a different line at the same time.
 for(let tries=0;tries<4;tries++){
  const b=await rOpen(x,p,a.path);
  if(!b||b.status!=='draft')rFail(409,'An agent has this batch. Wait until it finishes or return it before adding annotations.');
  const notes=JSON.parse(b.notes);
  if(notes.some(n=>n.id===a.noteId))return {batch:reviewPublic(b)};
  if(notes.length>=30)rFail(409,'Finish this batch first. Each batch can have up to 30 notes.');
  const saved=await rRun(x,"UPDATE annotation_batches SET notes=?,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status='draft'",JSON.stringify([...notes,row]),stamp,p,b.id,b.stamp);
  if(saved.meta.changes)return {batch:reviewPublic(await rBatch(x,p,b.id))};
 }
 rFail(409,'Another annotation was saved concurrently. Try again.');
}
async function changeNote(x,p,b,nid,a,del){
 rStamp(b,a?.stamp);
 const active=b.status!=='applied', revisit=active&&b.status!=='draft';
 const notes=JSON.parse(b.notes), n=notes.find(n=>n.id===nid&&!n.deleted);
 if(!n)rFail(404,'Annotation not found.');
 if(!del&&!rText(a.text,1,2600))rFail(400,'Enter a valid annotation.');
 if(!del&&n.text===a.text.trim())return {batch:reviewPublic(b)};
 if(revisit&&a.returnToDraft!==true)rFail(409,'An agent has this batch. Return it to the queue before editing or deleting annotations.');
 if(del&&active&&notes.length===1){
  const r=await rRun(x,'DELETE FROM annotation_batches WHERE project=? AND id=? AND stamp=? AND status=?',p,b.id,b.stamp,b.status);
  if(!r.meta.changes)rFail(409,'Annotation status changed. Refresh the page.');return {batch:null};
 }
 const next=notes.flatMap(k=>k.id!==nid?[k]:del?(active?[]:[{id:k.id,deleted:true}]):[{...k,text:a.text.trim(),edited:rNow()}]);
 // An applied revision is immutable. Only its separate note changes; for a
 // working batch, return to draft and invalidate every old delivery stamp.
 const r=active?await rRun(x,"UPDATE annotation_batches SET status='draft',notes=?,baseProof=NULL,baseVersion=NULL,plan=NULL,error=NULL,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status=?",JSON.stringify(next),rNow(),p,b.id,b.stamp,b.status)
   :await rRun(x,"UPDATE annotation_batches SET notes=?,stamp=stamp+1 WHERE project=? AND id=? AND stamp=? AND status='applied'",JSON.stringify(next),p,b.id,b.stamp);
 if(!r.meta.changes)rFail(409,'Annotation status changed. Refresh the page.');
 return {batch:reviewPublic(await rBatch(x,p,b.id))};
}
async function pickUp(x,p,b,stamp){
 rStamp(b,stamp);
 if(b.status==='applied')rFail(409,'This batch is complete.');
 if(b.status!=='draft'){await sameBase(x,p,b);return {batch:reviewPublic(b)}}
 const s=await rProject(x,p), prior=await rPrior(x,p,b.path);
 if(!prior||!s||s.sourceVersion!==prior.sourceVersion||!await rFile(x,p,b.path))rFail(409,'Compile and save the latest proof before handing annotations to an agent. Other drafts will remain unchanged.');
 const result=await rRun(x,"UPDATE annotation_batches SET status='reviewing',baseProof=?,baseVersion=?,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status='draft' AND EXISTS(SELECT 1 FROM projects WHERE id=? AND sourceVersion=?)",prior.id,s.sourceVersion,rNow(),p,b.id,b.stamp,p,s.sourceVersion);
 if(!result.meta.changes)rFail(409,'The manuscript or annotations changed. Claim the batch again.');
 return {batch:reviewPublic(await rBatch(x,p,b.id))};
}
async function sameBase(x,p,b){
 const s=await rProject(x,p);
 if(!s||b.baseVersion==null||b.baseVersion!==s.sourceVersion||!await rFile(x,p,b.path))
  rFail(409,'The source changed. Nothing was written. Return the batch and review it again.');
 return s;
}
async function readSource(x,p,b,path,line,limit){
 if(!b||!['reviewing','staged','failed'].includes(b.status))rFail(409,'Claim these notes first.');
 await sameBase(x,p,b);
 if(!rEditable(path)||!rCount(line,1,1000000)||!rCount(limit,1,400))rFail(400,'Choose a text source file and a line count.');
 const f=await rFile(x,p,path);
 if(!f||f.bytes>1048576)rFail(404,'Source missing or too large for handoff.');
 const obj=await x.bucket.get(f.key);
 if(!obj)rFail(409,'The source changed. Read the file again.');
 let lines;
 try{lines=rDec.decode(await new Response(obj.body).arrayBuffer()).split(/\r?\n/)}catch{rFail(400,'This file is not valid UTF-8 text.')}
 const body=lines.slice(line-1,line-1+limit).join('\n');
 if(body.length>36000)rFail(413,'The requested excerpt is too long. Request fewer lines.');
 await sameBase(x,p,b);
 return {path,etag:f.etag,firstLine:line,lastLine:Math.min(lines.length,line-1+limit),totalLines:lines.length,text:body};
}
// PDF comparison may split one source edit or merge adjacent edits. Only
// attribute a visible fragment when the source evidence has one owner.
function reviewDiffLinks(diff,replacements){
 const clean=s=>typeof s==='string'?s.normalize('NFKC').replace(/[\s{}\u00ad\u200b]/gu,''):'';
 const sources=replacements.map(r=>({before:clean(r.before),after:clean(r.after),ids:r.notes}));
 const owners=new Set(sources.flatMap(r=>r.ids));
 return diff.map(item=>{
  if(!item||typeof item!=='object')return item;
  const {noteId:ignored,...out}=item;
  const old=clean(item.old), revised=clean(item.new);
  if(owners.size===1)return {...out,noteId:[...owners][0]};
  if(!old&&!revised)return out;
  const ids=new Set();
  for(const r of sources){
   if(old&&!r.before.includes(old)||revised&&!r.after.includes(revised))continue;
   if(old===revised&&r.before===r.after)continue;
   if(old.length+revised.length<6&&(old!==r.before||revised!==r.after))continue;
   for(const id of r.ids)ids.add(id);
  }
  if(ids.size)out.noteId=ids.size===1?[...ids][0]:null;
  return out;
 });
}
function shapePlan(b,changes){
 if(!Array.isArray(changes)||changes.length<1||changes.length>60)rFail(400,'Submit 1–60 exact replacements.');
 const ids=new Set(JSON.parse(b.notes).map(n=>n.id)), covered=new Set(), paths=new Set();
 const replacements=changes.map(v=>{
  if(!Array.isArray(v?.notes)||v.notes.length!==1||!ids.has(v.notes[0]))rFail(400,'Each replacement must reference exactly one note from this batch.');
  if(!rEditable(v?.path)||!rText(v.before,1,8000)||typeof v.after!=='string'||v.after.length>15000||/\x00/.test(v.after))rFail(400,'Each replacement needs a file, unique original text, replacement and note IDs.');
  covered.add(v.notes[0]);paths.add(v.path);return {path:v.path,before:v.before,after:v.after,notes:[v.notes[0]]};
 });
 if(covered.size!==ids.size)rFail(400,'Some annotations have no corresponding edits. Partial submissions are not allowed.');
 if(paths.size>16)rFail(413,'A batch can edit up to 16 text files.');
 if(rEnc.encode(JSON.stringify(replacements)).length>116000)rFail(413,'The patch is too large. Keep only the context needed to locate the edits.');
 return {paths,replacements};
}
async function materialize(x,p,paths,changes,links){
 const result=[];
 for(const path of paths){
  const f=await rFile(x,p,path);
  if(!f||f.bytes>1048576)rFail(409,'Editable source not found: '+path);
  const o=await x.bucket.get(f.key);if(!o)rFail(409,'Source changed: '+path);
  let bytes;
  try{bytes=reviseText(path,await new Response(o.body).arrayBuffer(),changes,links)}catch(e){rFail(409,e.message)}
  if(bytes.byteLength>1048576)rFail(413,'Patched source is too large: '+path);
  result.push({f,bytes,sha:await rHashes(bytes)});
 }
 return result;
}
async function stageReview(x,p,b,stamp,input){
 rStamp(b,stamp);
 if(!['reviewing','failed','staged'].includes(b.status))rFail(409,'Claim these notes first.');
 const {paths,replacements}=shapePlan(b,input);
 await sameBase(x,p,b);
 const written=await materialize(x,p,paths,replacements);
 const plan={replacements,files:written.map(({f,sha})=>({path:f.path,etag:f.etag,sha}))};
 const z=await rRun(x,"UPDATE annotation_batches SET status='staged',plan=?,error=NULL,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND EXISTS(SELECT 1 FROM projects WHERE id=? AND sourceVersion=?)",JSON.stringify(plan),rNow(),p,b.id,b.stamp,p,b.baseVersion);
 if(!z.meta.changes)rFail(409,'The annotations or source changed. The patch was not submitted.');
 return {batch:reviewPublic(await rBatch(x,p,b.id)),message:'Patch staged. Open the project proof to compile and verify it. All changes will be saved together only if compilation succeeds.'};
}

async function failReview(x,p,b,a){
 rStamp(b,a?.stamp);
 if(b.status!=='staged'||!rText(a.error,1,900))rFail(409,'This batch is no longer staged for compilation.');
 const r=await rRun(x,"UPDATE annotation_batches SET status='failed',error=?,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status='staged'",a.error,rNow(),p,b.id,b.stamp);
 if(!r.meta.changes)rFail(409,'Another window completed or updated this revision.');
 return {batch:reviewPublic(await rBatch(x,p,b.id))};
}
async function resetReview(x,p,b,stamp){
 rStamp(b,stamp);
 if(b.status==='applied'||b.status==='draft')rFail(409,'This batch is not being processed.');
 const r=await rRun(x,"UPDATE annotation_batches SET status='draft',baseProof=NULL,baseVersion=NULL,plan=NULL,error=NULL,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status<>'applied'",rNow(),p,b.id,b.stamp);
 if(!r.meta.changes)rFail(409,'This batch changed. Refresh the page.');
 return {batch:reviewPublic(await rBatch(x,p,b.id))};
}
async function commitReview(x,p,b,r){
 if(!b||b.status!=='staged')rFail(409,'This batch is not ready or has already been published.');
 const length=+r.headers.get('content-length');
 if(!length||length>reviewLimit+1048576+600*1024)rFail(413,'The proof is too large.');
 let form,meta,hashes,state;
 try{
  form=await r.formData();const raw=form.get('meta'), rawHashes=form.get('hashes');
  if(typeof raw!=='string'||raw.length>1000000||typeof rawHashes!=='string'||rawHashes.length>10000)throw Error();
  meta=JSON.parse(raw);hashes=JSON.parse(rawHashes);state=decodeProofState(form);
 }catch{rFail(400,'Invalid compilation handoff.')}
 const stamp=Number(form.get('stamp'));rStamp(b,stamp);
 const pdf=form.get('pdf');
 if(!pdf||typeof pdf==='string'||pdf.size<6||pdf.size>reviewLimit||await pdf.slice(0,5).text()!=='%PDF-'||
    !Array.isArray(meta?.pages)||!meta.pages.length||meta.pages.length>1000||meta.pages.some(page=>!Array.isArray(page)||page.length!==2||page.some(v=>typeof v!=='number'||!(v>0&&v<20000)))||
    !Array.isArray(meta.diff)||!Array.isArray(hashes))rFail(400,'Invalid annotated PDF or layout metadata.');
 await sameBase(x,p,b);
 const plan=JSON.parse(b.plan), links=[], work=await materialize(x,p,plan.files.map(f=>f.path),plan.replacements,links);
 if(hashes.length!==work.length||work.some(({f,sha})=>!plan.files.some(k=>k.path===f.path&&k.etag===f.etag&&k.sha===sha)||!hashes.some(k=>k?.path===f.path&&k.sha===sha)))
  rFail(409,'The compiled files differ from the staged patch. No files were written.');
 const prior=await rProof(x,p,b.baseProof);
 if(!prior||prior.path!==b.path||prior.sourceVersion!==b.baseVersion)rFail(409,'The baseline proof for this batch changed.');
 const changes=work.map(f=>({...f,etag:rId()})), id=rId(), now=rNow(), version=b.baseVersion+changes.length;
 const pdfBytes=await pdf.arrayBuffer();
 if(!compiledPdfShape(pdfBytes))rFail(400,'The PDF is incomplete. The batch was not saved.');
 const previous=await x.bucket.get(rProofKey(p,prior.id,'.json'));
 if(!previous)rFail(409,'Baseline proof record not found.');
 const prevCount=(await new Response(previous.body).json()).pages.length;
 const obj={...meta,id,path:b.path,sourceVersion:version,updated:now,pdfHash:await rHashes(pdfBytes),prev:true,prevCount,
   diff:reviewDiffLinks(meta.diff,plan.replacements),
   annotationRevision:{batch:b.id,count:JSON.parse(b.notes).length,links}};
 delete obj.state;
 const jsonBytes=rEnc.encode(JSON.stringify(obj));
 const pdfKey=rProofKey(p,id,'.pdf'), metaKey=rProofKey(p,id,'.json'), stateKey=rProofKey(p,id,'.state'), size=pdfBytes.byteLength+jsonBytes.byteLength+(state?.byteLength??0);
 for(const c of changes)c.key='projects/'+p+'/files/'+c.etag;
 const cleanup=keys=>Promise.all(keys.map(key=>x.bucket.delete(key).catch(()=>{})));
 const newKeys=[...changes.map(c=>c.key),pdfKey,metaKey,...(state?[stateKey]:[])];
 try{
  for(const c of changes)await x.bucket.put(c.key,c.bytes);
  await x.bucket.put(pdfKey,pdfBytes);await x.bucket.put(metaKey,jsonBytes);if(state)await x.bucket.put(stateKey,state);
 }catch{await cleanup(newKeys);rFail(503,'Could not stage the new proof. Annotations and source files are intact.')}
 const guard='INSERT INTO annotation_commit_guard(id,valid) VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM annotation_batches b JOIN projects p ON p.id=b.project WHERE b.id=? AND b.project=? AND b.stamp=? AND b.status=? AND p.sourceVersion=?) THEN 1 ELSE 0 END)';
 let confirmed=false;
 try{
  const at=(s,...a)=>rAt(x.db,s,...a), result=await x.db.batch([
   at(guard,id,b.id,p,b.stamp,'staged',b.baseVersion),
   ...changes.map(c=>at('UPDATE files SET key=?,bytes=?,etag=?,updated=? WHERE project=? AND path=? AND etag=?',c.key,c.bytes.byteLength,c.etag,now,p,c.f.path,c.f.etag)),
   at('UPDATE annotation_commit_guard SET valid=COALESCE((SELECT sourceVersion=? FROM projects WHERE id=?),0) WHERE id=?',version,p,id),
   at('INSERT INTO proofs(id,project,path,sourceVersion,bytes,updated) VALUES(?,?,?,?,?,?)',id,p,b.path,version,size,now),
   at("UPDATE annotation_batches SET status='applied',resultProof=?,plan=NULL,error=NULL,stamp=stamp+1,updated=? WHERE project=? AND id=? AND stamp=? AND status='staged'",id,now,p,b.id,b.stamp),
   at('DELETE FROM annotation_commit_guard WHERE id=?',id)
  ]);
  confirmed=Array.isArray(result)&&result.length===changes.length+5&&result.every(q=>q.success!==false)&&result.at(-2)?.meta?.changes===1;
 }catch{/* D1 batch rolls back on a failed CHECK, or a network response may be uncertain. */}
 if(!confirmed){
  let recorded;
  try{recorded=await rBatch(x,p,b.id)}catch{
   // On an unknown D1 outcome, protected staged objects are safer than deleting
   // a PDF that might have been committed. They are not publicly addressable.
   rFail(503,'Could not confirm publication. Refresh the batch status before submitting again.');
  }
  if(recorded?.resultProof!==id){
   await cleanup(newKeys);
   rFail(409,'Files or annotations changed during compilation. Nothing was saved. Check the latest status.');
  }
 }
 // Publicly visible application state changed only inside the single D1 batch.
 // Previously visible sources remain in ordered version history for older proofs.
 scheduleProofRetention({DB:x.db,BUCKET:x.bucket},x.ctx,p,b.path,meta);
 return {batch:reviewPublic(await rBatch(x,p,b.id)),proof:{id,path:b.path,sourceVersion:version,bytes:size,updated:now}};
}
const rContext=(env,ctx)=>({db:env.DB,bucket:env.BUCKET,ctx});
const rRoute=/^annotations(?:\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?)?$/;
export async function handleAnnotations(request,env,ctx,pid,tail,url){
 const x=rContext(env,ctx), m=request.method;
 try{
  const match=rRoute.exec(tail);
  if(!match)rFail(404,'Annotation page not found.');
  const [,id,act,child]=match;
  if(!id&&m==='GET')return rOk(await readNotes(x,pid,url.searchParams.get('path')));
  if(!id&&m==='POST')return rOk(await addNote(x,pid,await rJson(request,55000)),201);
  if(id==='archive'&&!act&&m==='GET')return rOk(await readArchive(x,pid,url.searchParams.get('path'),url.searchParams.get('before')));
  if(!rUuid(id))rFail(404,'Annotation batch not found.');
  const b=await rBatch(x,pid,id);if(!b)rFail(404,'Annotation batch not found.');
  if(act==='note'&&rUuid(child)&&['PATCH','DELETE'].includes(m))return rOk(await changeNote(x,pid,b,child,await rJson(request,16000),m==='DELETE'));
  if(child)rFail(404,'Annotation action not found.');
  if((!act||act==='notes')&&m==='GET')return rOk({batch:reviewPublic(b)});
  if(act==='proposal'&&m==='GET'&&b.status==='staged'){await sameBase(x,pid,b);return rOk({batch:reviewPublic(b),plan:JSON.parse(b.plan)})}
  if(act==='source'&&m==='GET')return rOk(await readSource(x,pid,b,url.searchParams.get('path'),Number(url.searchParams.get('line')??1),Number(url.searchParams.get('limit')??240)));
  if(act==='commit'&&m==='POST')return rOk(await commitReview(x,pid,b,request),201);
  if(!['claim','stage','fail','return','retry'].includes(act)||m!=='POST')rFail(404,'Annotation action not found.');
  const a=await rJson(request);
  if(act==='claim')return rOk(await pickUp(x,pid,b,a?.stamp));
  if(act==='stage')return rOk(await stageReview(x,pid,b,a?.stamp,a?.replacements));
  if(act==='fail')return rOk(await failReview(x,pid,b,a));
  if(act==='return')return rOk(await resetReview(x,pid,b,a?.stamp));
  if(act==='retry'){
   rStamp(b,a?.stamp);if(b.status!=='failed'||!b.plan)rFail(409,'No compilation is available to retry.');
   return rOk(await stageReview(x,pid,b,b.stamp,JSON.parse(b.plan).replacements));
  }
 }catch(e){return e instanceof ReviewError?rOk({error:e.message},e.status):rOk({error:'Unable to update notes. Try again shortly.'},500)}
}
const rProps={project_id:{type:'string',description:'Project ID'},batch_id:{type:'string',description:'Annotation batch ID'},stamp:{type:'integer',description:'Current batch version from the read or claim response'},path:{type:'string',description:'Project-relative manuscript or source file path'}};
const rSchemas=(description,names,required,other={})=>({description,inputSchema:{type:'object',properties:{...Object.fromEntries(names.map(k=>[k,rProps[k]])),...other},required,additionalProperties:false}});

// Both browser and MCP use the same owner-scoped, confirmed deletion.
export async function deletePrivateProject(env,p,title,ownerId){
 if(!rUuid(p)||typeof title!=='string'||!title.length||title.length>120)rFail(400,'Enter the exact project name to confirm deletion.');
 const x=rContext(env), hash=await rHashes(rEnc.encode(title));
 const marker=()=>rOne(x,'SELECT title_hash FROM project_deletions WHERE id=? AND owner=?',p,ownerId);
 const existing=await marker();
 if(existing){
  if(existing.title_hash!==hash)rFail(409,'The project name does not match.');
 }else{
  const project=await rOne(x,'SELECT title FROM projects WHERE id=? AND owner=?',p,ownerId);
  if(!project)rFail(404,'Project not found.');
  if(project.title!==title)rFail(409,'The project name does not match.');
  const guard=rId(), at=(sql,...args)=>rAt(x.db,sql,...args);
  try{
   // The guard and all relational deletions commit together. File deletion
   // triggers append history, so remove file_changes after deleting files.
   await x.db.batch([
    at('INSERT INTO annotation_commit_guard(id,valid) VALUES(?,CASE WHEN EXISTS(SELECT 1 FROM projects WHERE id=? AND owner=? AND title=?) THEN 1 ELSE 0 END)',guard,p,ownerId,title),
    at('INSERT INTO project_deletions(id,owner,title_hash) VALUES(?,?,?)',p,ownerId,hash),
    ...['annotation_batches','views','proofs','files','file_changes'].map(table=>at('DELETE FROM '+table+' WHERE project=?',p)),
    at('DELETE FROM projects WHERE id=? AND owner=?',p,ownerId),
    at('DELETE FROM annotation_commit_guard WHERE id=?',guard)
   ]);
  }catch{
   const saved=await marker();
   if(saved?.title_hash!==hash)rFail(409,'Project changed or deletion could not be committed. Refresh and retry.');
  }
 }
 // Do not trust object keys from the database. Sweep exact UUID namespaces,
 // including unreferenced historical objects and unfinished MCP imports.
 let objects=0;
 try{
  for(const prefix of ['projects/'+p+'/','import-staging/'+p+'/']){
   // Always list from the beginning after removing a page, to avoid skipping
   // keys when objects are removed during traversal.
   for(let page=0;;page++){
    const result=await x.bucket.list({prefix,limit:1000});
    const keys=result.objects.map(o=>o.key);
    if(keys.some(key=>!key.startsWith(prefix)))throw Error('Unexpected object prefix');
    if(!keys.length){if(result.truncated)throw Error('Incomplete listing');break}
    if(page>=100)throw Error('Cleanup requires another pass');
    await x.bucket.delete(keys);objects+=keys.length;
   }
  }
 }catch{rFail(503,'Project removed from the list, but storage cleanup is incomplete. Retry the same deletion to finish.')}
 return {deleted:true,project_id:p,objects_deleted:objects,storage_clean:true};
}

const ppChunk=73728;
const projectTools=[
 {name:'paper_project_delete',title:'Permanently delete a private manuscript project',annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:true},...rSchemas('Only call when the owner explicitly requests permanent deletion of this exact project in the current conversation. First list projects to verify the ID and exact title. Irreversibly removes all source files, PDF proofs, revision history, annotations, bookmarks and staged uploads. Use the same ID and exact title to retry an incomplete cleanup.', ['project_id'],['project_id','confirm_title'],{confirm_title:{type:'string',minLength:1,maxLength:120,description:'Exact current project title confirming permanent deletion'}})},
 {name:'paper_project_create',title:'Create a private manuscript project',annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true},...rSchemas('Create a project at the owner\'s request. Reuse the same UUID for retries to avoid creating duplicate projects.',[],['title','request_id'],{title:{type:'string',minLength:1,maxLength:120},request_id:{type:'string',description:'UUID for this creation request'}})},
 {name:'paper_project_upload',title:'Upload a file to a private manuscript project',annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true},...rSchemas('Upload only files specified by the owner. Never overwrite a file with different contents. Preserve relative paths when extracting ZIP archives. Send consecutive zero-based part numbers with standard Base64 data in chunks of 73728 raw bytes, except for a potentially shorter final chunk. Omit both part and data to commit and verify the byte count and SHA-256.', ['project_id','path'],['project_id','path','bytes','sha256'],{bytes:{type:'integer',minimum:0,maximum:reviewLimit},sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},part:{type:'integer',minimum:0},data:{type:'string',maxLength:98304},make_main:{type:'boolean',description:'Set this .tex file as the main manuscript on commit'}})}
];
async function callProjectTool(name,a,x){
 if(!a||typeof a!=='object'||Array.isArray(a))rFail(400,'Invalid project request.');
 if(name==='paper_project_delete'){
  if(Object.keys(a).some(k=>!['project_id','confirm_title'].includes(k)))rFail(400,'Invalid project request.');
  return deletePrivateProject({DB:x.db,BUCKET:x.bucket},a.project_id,a.confirm_title,reviewScope);
 }
 if(name==='paper_project_create'){
  const title=typeof a.title==='string'?a.title.trim():'',p=a.request_id;
  if(!rUuid(p)||!title||title.length>120)rFail(400,'Invalid project title or request ID.');
  const now=rNow();
  await rRun(x,'INSERT OR IGNORE INTO projects(id,owner,title,updated,created) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM project_deletions WHERE id=?)',p,reviewScope,title,now,now,p);
  const project=await rProject(x,p);
  if(!project||project.title!==title)rFail(409,'This request ID belongs to another project.');
  return {project:{id:p,title:project.title,main:project.main,sourceVersion:project.sourceVersion}};
 }
 const p=a.project_id,f=a.path,n=a.bytes,h=a.sha256,b=x.bucket;
 if(!rUuid(p)||!rPath(f)||!Number.isSafeInteger(n)||n<0||n>reviewLimit||
    typeof h!=='string'||!/^[a-f0-9]{64}$/.test(h)||(a.make_main!==undefined&&typeof a.make_main!=='boolean')||(a.make_main&&!rTex(f)))rFail(400,'Invalid upload parameters.');
 if(!await rProject(x,p))rFail(404,'Project not found.');
 const current=()=>rOne(x,'SELECT path,key,bytes,etag FROM files WHERE project=? AND path=?',p,f);
 const setMain=async()=>{if(a.make_main)await rRun(x,'UPDATE projects SET main=?,updated=? WHERE id=? AND owner=? AND COALESCE(main,?)<>? AND EXISTS(SELECT 1 FROM files WHERE project=? AND path=?)',f,rNow(),p,reviewScope,'',f,p,f)};
 const response=async extra=>({uploaded:true,path:f,bytes:n,sha256:h,sourceVersion:(await rProject(x,p))?.sourceVersion,...extra});
 const acknowledge=async found=>{
  const obj=found.bytes===n?await b.get(found.key):null;
  if(!obj||await rHashes(await new Response(obj.body).arrayBuffer())!==h)rFail(409,'A file with that name already exists. It was not overwritten.');
  await setMain();
  return response({already_present:true});
 };
 const previous=await current();
 if(previous)return acknowledge(previous);
 const base='import-staging/'+p+'/'+await rHashes(rEnc.encode(f))+'/'+h+'-'+n+'/';
 const count=Math.ceil(n/ppChunk), size=i=>Math.min(ppChunk,n-i*ppChunk);
 if(a.part!==undefined||a.data!==undefined){
  if(!Number.isInteger(a.part)||a.part<0||a.part>=count||a.make_main||typeof a.data!=='string'||a.data.length>98304||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data)||a.data.length%4)rFail(400,'Invalid file chunk or Base64 data.');
  let bytes;
  try{bytes=Uint8Array.from(atob(a.data),c=>c.charCodeAt(0))}catch{rFail(400,'Invalid Base64 chunk.')}
  if(bytes.length!==size(a.part))rFail(400,'Incorrect chunk size.');
  await b.put(base+a.part,bytes);
  if(!await rProject(x,p)){await b.delete(base+a.part);rFail(404,'Project not found.');}
  return {staged:true,path:f,part:a.part,parts:count};
 }
 const bytes=new Uint8Array(n);
 for(let i=0;i<count;i++){
  const part=await b.get(base+i);
  if(!part||part.size!==size(i))rFail(409,'Missing chunk: '+i);
  const contents=new Uint8Array(await new Response(part.body).arrayBuffer());
  if(contents.length!==size(i))rFail(409,'Incorrect chunk size: '+i);
  bytes.set(contents,i*ppChunk);
 }
 if(await rHashes(bytes)!==h)rFail(409,'File verification failed. Nothing was saved.');
 const etag=rId(),key='projects/'+p+'/files/'+etag;
 await b.put(key,bytes);
 let result;
 try{result=await rRun(x,'INSERT OR IGNORE INTO files(project,path,key,bytes,etag,updated) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND owner=?)',p,f,key,n,etag,rNow(),p,reviewScope)}
 catch{
  const found=await current();
  if(found?.key!==key){
   const retained=await rOne(x,'SELECT 1 AS retained FROM file_changes WHERE project=? AND oldKey=? LIMIT 1',p,key);
   if(!retained)await b.delete(key).catch(()=>{});
   if(found)return acknowledge(found);
   rFail(503,'Could not confirm the write. Refresh the project first.');
  }
  result={meta:{changes:1}};
 }
 if(!result?.meta?.changes){
  await b.delete(key).catch(()=>{});
  const found=await current();if(found)return acknowledge(found);
  rFail(404,'This project no longer exists.');
 }
 await setMain();
 const cleanup=Promise.allSettled(Array.from({length:count},(_,i)=>b.delete(base+i)));
 if(x.ctx?.waitUntil)x.ctx.waitUntil(cleanup);else await cleanup;
 return response({});
}

// Independent reads of the latest saved project, without claiming annotations.
const projectReadLimit=4*1048576;
const projectReadTools=[
 {name:'paper_project_files',title:'List files in a private manuscript project',annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true},...rSchemas('Read only. List all current project files with relative paths, sizes, types, main manuscript flags, ETags and the project source version. No annotation claim required.',['project_id'],['project_id'])},
 {name:'paper_project_read',title:'Read a private project source file',annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true},...rSchemas('Read only. Read the latest saved UTF-8 source in the specified project. Omit path for the main manuscript. No annotation claim required. Returns source version, ETag, total lines and actual line range. Maximum 400 lines and 36000 characters per request, with a 4 MiB file limit.',['project_id','path'],['project_id'],{first_line:{type:'integer',minimum:1,maximum:1000000},line_count:{type:'integer',minimum:1,maximum:400}})}
];
async function callProjectReadTool(name,a,x){
 if(!a||typeof a!=='object'||Array.isArray(a)||!rUuid(a.project_id))rFail(400,'Select a valid project.');
 const p=a.project_id, allowed=name==='paper_project_files'?['project_id']:['project_id','path','first_line','line_count'];
 if(Object.keys(a).some(k=>!allowed.includes(k)))rFail(400,'Invalid project read parameters.');
 // Read project metadata and the current file index in one D1 statement,
 // so a concurrent save cannot mismatch sourceVersion and an immutable R2 key.
 const fields='p.id,p.title,p.main,p.sourceVersion,f.path,f.bytes,f.etag,f.updated';
 const project=row=>({id:row.id,title:row.title,main:row.main,sourceVersion:row.sourceVersion});
 if(name==='paper_project_files'){
  const rows=await rAll(x,'SELECT '+fields+' FROM projects p LEFT JOIN files f ON f.project=p.id WHERE p.id=? AND p.owner=? ORDER BY f.path',p,reviewScope);
  if(!rows.length)rFail(404,'Project not found.');
  return {project:project(rows[0]),files:rows.filter(r=>r.path!==null).map(r=>({path:r.path,bytes:r.bytes,etag:r.etag,updated:r.updated,type:r.path.split('/').at(-1).includes('.')?r.path.split('.').at(-1).toLowerCase():null,isMain:r.path===r.main,readable:rEditable(r.path)&&r.bytes<=projectReadLimit}))};
 }
 const line=a.first_line===undefined?1:a.first_line,limit=a.line_count===undefined?240:a.line_count;
 if((a.path!==undefined&&!rEditable(a.path))||!rCount(line,1,1000000)||!rCount(limit,1,400))rFail(400,'Select a valid project text file and line count.');
 const row=await rOne(x,'SELECT '+fields+',f.key FROM projects p LEFT JOIN files f ON f.project=p.id AND f.path=COALESCE(?,p.main) WHERE p.id=? AND p.owner=?',a.path??null,p,reviewScope);
 if(!row)rFail(404,'Project not found.');
 if(a.path===undefined&&!row.main)rFail(404,'No main manuscript is set. Specify path.');
 if(!row.path||!rEditable(row.path))rFail(404,'Readable source file not found.');
 if(row.bytes>projectReadLimit)rFail(413,'This tool cannot read files larger than 4 MiB.');
 if(!row.key?.startsWith('projects/'+p+'/files/'))rFail(409,'Invalid source file storage record.');
 const obj=await x.bucket.get(row.key);
 if(!obj||obj.size!==row.bytes)rFail(409,'Source file unavailable. Try reading it again.');
 let lines;
 try{
  const text=rDec.decode(await new Response(obj.body).arrayBuffer());
  if(text.includes('\x00'))throw Error('Binary source');
  lines=text.split(/\r?\n/);
 }catch{rFail(400,'This file is not valid UTF-8 text.')}
 if(line>lines.length)rFail(400,'Start line exceeds the total line count.');
 const body=lines.slice(line-1,line-1+limit).join('\n');
 if(body.length>36000)rFail(413,'The requested excerpt is too long. Request fewer lines.');
 return {project:project(row),path:row.path,etag:row.etag,sourceVersion:row.sourceVersion,firstLine:line,lastLine:Math.min(lines.length,line-1+limit),totalLines:lines.length,text:body};
}

const reviewTools=[
 {name:'paper_review_list',title:'List private projects and annotations',annotations:{readOnlyHint:true},...rSchemas('Read only, for the owner. Omit arguments to list projects. Provide project_id and optionally path to inspect the current batch, full annotations and recent completed batches.',['project_id','path'],[])},
 {name:'paper_review_claim',title:'Claim an annotation batch',annotations:{readOnlyHint:false},...rSchemas('Use only when the owner explicitly asks in this conversation to process this batch. Locks the batch and returns all annotations, the baseline and a list of readable sources. Leaves the manuscript unchanged.',['project_id','batch_id','stamp'],['project_id','batch_id','stamp'])},
 {name:'paper_review_source',title:'Read a source from the batch baseline',annotations:{readOnlyHint:true},...rSchemas('Read only. Read a source file from the frozen baseline of a claimed batch. Check the returned line count and request additional ranges as needed.',['project_id','batch_id','path'],['project_id','batch_id','path'],{first_line:{type:'integer',minimum:1},line_count:{type:'integer',minimum:1,maximum:400}})},
 {name:'paper_review_submit',title:'Submit a patch for the entire batch',annotations:{readOnlyHint:false},...rSchemas('Use only when the owner explicitly requests edits for this batch. Submit exact source replacements covering every annotation. Put exactly one relevant annotation ID in each replacement’s notes array. Reuse that ID across all edits for the same annotation. Split changes for different annotations into separate non-overlapping replacements. Source files remain unchanged until the new proof compiles successfully. The browser with this project open compiles and verifies the patch and publishes all edits as one revision. Read the batch status again. Only applied means complete.',['project_id','batch_id','stamp'],['project_id','batch_id','stamp','replacements'],{replacements:{type:'array',minItems:1,maxItems:60,items:{type:'object',properties:{path:{type:'string'},before:{type:'string'},after:{type:'string'},notes:{type:'array',description:'Exactly one annotation ID. The same ID may appear in multiple replacements.',items:{type:'string'},minItems:1,maxItems:1}},required:['path','before','after','notes'],additionalProperties:false}}})},
];
async function callReviewTool(name,a,x){
 if(!a||typeof a!=='object')rFail(400,'Select a valid project.');
 if(name==='paper_review_list'&&!a.project_id){
  const projects=await rAll(x,'SELECT id,title,main,sourceVersion FROM projects WHERE owner=? ORDER BY updated DESC LIMIT 100',reviewScope);
  return {projects};
 }
 const p=a.project_id, s=rUuid(p)?await rProject(x,p):null;
 if(!s)rFail(404,'Project not found.');
 if(name==='paper_review_list')return {project:{id:p,title:s.title,main:s.main,sourceVersion:s.sourceVersion},...(await readNotes(x,p,a.path||s.main))};
 const b=rUuid(a.batch_id)&&await rBatch(x,p,a.batch_id);
 if(!b)rFail(404,'Annotation batch not found in this project.');
 if(name==='paper_review_claim'){
  const claimed=await pickUp(x,p,b,a.stamp);
  return {...claimed,files:await rAll(x,'SELECT path,bytes,etag FROM files WHERE project=? ORDER BY path',p)};
 }
 if(name==='paper_review_source')return readSource(x,p,b,a.path,a.first_line??1,a.line_count??240);
 if(name==='paper_review_submit')return stageReview(x,p,b,a.stamp,a.replacements);
 rFail(404,'Tool not found.');
}
export async function handleReviewMcp(request,env,ctx,isOwner,icon){
 if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}});
 const from=request.headers.get('origin');
 if(from&&from!==new URL(request.url).origin&&['cross-site','same-site'].includes(request.headers.get('sec-fetch-site')))return rOk({error:'Invalid cross-site browser request.'},403);
 let a;
 try{a=await rJson(request,155000)}catch{return rOk({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON-RPC request'}},400)}
 const id=a?.id??null;
 const reply=result=>rOk({jsonrpc:'2.0',id,result});
 if(a?.jsonrpc!=='2.0')return rOk({jsonrpc:'2.0',id,error:{code:-32600,message:'Invalid Request'}},400);
 const mcpServerInfo={
  name:'ownrefine',version:'1.0.0',
  icons:[{src:icon,mimeType:'image/svg+xml',sizes:['any']}]
 };
 if(a.method==='server/discover')return reply({
  resultType:'complete',supportedVersions:['2026-07-28'],capabilities:{tools:{}},
  _meta:{'io.modelcontextprotocol/serverInfo':mcpServerInfo},ttlMs:3600000,cacheScope:'private'
 });
 if(a.method==='initialize')return reply({protocolVersion:a.params?.protocolVersion==='2025-06-18'?'2025-06-18':'2026-07-28',capabilities:{tools:{}},serverInfo:mcpServerInfo});
 if(a.method==='notifications/initialized')return new Response(null,{status:202});
 if(a.method==='tools/list')return reply({tools:[...reviewTools,...projectTools,...projectReadTools]});
 if(a.method==='ping')return reply({});
 if(a.method!=='tools/call')return rOk({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
 try{
  if(!isOwner)rFail(403,'Only the site owner can use the annotation tools.');
  const name=a.params?.name,args=a.params?.arguments??{},x=rContext(env,ctx);
  const out=await (projectReadTools.some(t=>t.name===name)?callProjectReadTool(name,args,x):projectTools.some(t=>t.name===name)?callProjectTool(name,args,x):callReviewTool(name,args,x));
  return reply({structuredContent:out,content:[{type:'text',text:JSON.stringify(out)}]});
 }catch(e){return reply({isError:true,content:[{type:'text',text:e instanceof ReviewError?e.message:'Annotation tools are temporarily unavailable.'}]})}
}
