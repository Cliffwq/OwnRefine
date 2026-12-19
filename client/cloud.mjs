import {projectMatcher} from './project-search.mjs';
import {counted,tr,locale,english,localError} from './i18n.mjs';
import {decodeEnvelope,encodeFileKey,fromBase64} from './bytes.mjs';
import {reviseText} from './review-patch.mjs';
import {createAnnotations} from './annotations-ui.mjs';
import {createSourceCache} from './source-cache.mjs';
import {openingUrl,takeOpening} from './opening.mjs';
const el=id=>document.getElementById(id);
const mk=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const href=(id,path='')=>'/api/projects/'+encodeURIComponent(id)+path;
const fileHref=(id,path)=>href(id,'/file?'+new URLSearchParams({path}));
const proofHref=(id,rid,ext)=>href(id,'/proof/'+encodeURIComponent(rid)+(['content','state','basis'].includes(ext)?'/'+ext:'.'+ext));
const fileDataHref=(id,p)=>href(id,'/file?key='+encodeFileKey(p));
const proofSources=(id,proof,p)=>href(id,'/proof-sources?proof='+encodeURIComponent(proof)+(p?'&key='+encodeFileKey(p):''));
const bytes=n=>{if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';if(n<1073741824)return (n/1048576).toFixed(2)+' MB';return (n/1073741824).toFixed(2)+' GB'};
const day=t=>t?new Intl.DateTimeFormat(locale,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(t)):'…';
const storageGet=k=>{try{return JSON.parse(localStorage.getItem(k))}catch{}};
const storageSet=(k,x)=>{try{localStorage.setItem(k,JSON.stringify(x))}catch{}};
// An inspection link uses the same authenticated reader, without moving the
// owner's reading bookmark or starting automatic compilation on open.
const readOnlyPreview=new URLSearchParams(location.search).get('preview')==='read-only';
const icon=(id)=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#'+id);svg.append(use);return svg};
function action(text,fn,cls=''){const b=mk('button',text,cls);b.type='button';b.addEventListener('click',fn);return b}
class ApiError extends Error{constructor(status,message){super(localError(message,status));this.status=status}}
async function api(path,opts={}){
 if(readOnlyPreview&&!/^(GET|HEAD)$/i.test(opts.method??'GET'))throw new ApiError(409,tr('Changes cannot be saved in read-only preview.'));
 const r=await fetch(path,{cache:'no-store',credentials:'same-origin',...opts});
 if(!r.ok){
  const j=r.headers.get('content-type')?.includes('application/json')?await r.json().catch(()=>null):null;
  throw new ApiError(r.status,j?.error||j?.message||((r.status===401||r.status===403)?tr('Sign in with the site owner’s ChatGPT account.'):tr('Request failed (')+r.status+(tr('closeParen'))));
 }
 return r;
}
const json=(p)=>api(p).then(r=>r.json());
const send=(p,method,data)=>api(p,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}).then(r=>r.json());
const compiler=()=>import('./tex.mjs');
const readyCompiler=()=>compiler().then(async lib=>[lib,await lib.prepareCompiler()]);
const needsDisplayDiff=m=>m?.textDiffSchema!==4&&!m?.revisionsHidden&&!!(m?.diff?.length||m?.annotationRevision?.count);
export function startOnlineProof(reader){
 let uploadingFiles=false,runningBatch=false,lastBatchAttempt='',session=null, projects=[], selected=null, path=null, proof=null, screen='portal', compiling=false, unsaved=null, inFlight=null, generation=0, attempted='', viewTimer, editingFile=null, fileConfirm=null, lastRoot=null, compileNotice=null,compileProbe=null;
 const settingsDrafts=new Map(), expandedFileFolders=new Map(), archivePages=new Map(), temporaryProofs=new Map(), repairedRevisions=new Map(), sourceCache=createSourceCache();
 let archived=null,archiveTurn=0,archivePending=0,temporaryBusy=false,runningForce=false,openingTurn=0;
 const getCurrent=()=>selected?.project?.id;
 const key=(id,p)=>'ownrefine-view:'+id+':'+p;
 const note=(message,bad=false)=>{const n=el('portalNotice');n.textContent=message;n.hidden=!message;n.classList.toggle('bad',bad)};
 const notify=(e)=>screen==='portal'?note(localError(e.message||String(e)),true):reader.toast(localError(e.message||String(e)));
 const guarded=f=>(...args)=>Promise.resolve().then(()=>f(...args)).catch(notify);
 const panel=()=>{
  if(reader.currentTab()==='files')renderFiles(reader.sidebar);
  if(reader.currentTab()==='settings')renderSettings(reader.sidebar);
 };
 const titleBox=el('projectTitle').parentElement;
 const titleText=el('projectTitle');
 let titleFitFrame=0;
 function fitTitle(){
  cancelAnimationFrame(titleFitFrame);
  titleFitFrame=requestAnimationFrame(()=>{
   if(!titleBox.clientWidth||!titleBox.clientHeight||!titleText.textContent)return;
   let lo=5,hi=20;
   for(let i=0;i<12;i++){
    const mid=(lo+hi)/2;titleText.style.fontSize=mid+'px';
    const h=titleText.getBoundingClientRect().height,w=titleBox.clientWidth;
    if(h<=titleBox.clientHeight+.05&&titleText.scrollWidth<=w)lo=mid;else hi=mid;
   }
   titleText.style.fontSize=lo+'px';
  });
 }
 new ResizeObserver(fitTitle).observe(titleBox);
 document.fonts?.ready.then(fitTitle);
 const annotations=createAnnotations({reader,json,send,href,files:()=>selected?.files||[],onStaged:()=>maybeCompile(),onArchive:showArchivedNote,onReturn:returnLatest,inArchive:()=>!!(archived||archivePending)});
 function switchScreen(to){screen=to;document.body.dataset.screen=to;el('projectMenu').hidden=true;el('projectSwitch').setAttribute('aria-expanded','false');el('diagnostics').hidden=true;el('foot').setAttribute('aria-expanded','false');if(to!=='reader')el('historyReader').hidden=true;}
 function abandonArchive(){archived=null;archiveTurn++;archivePending=0;temporaryProofs.clear();el('historyReader').hidden=true;}
 function updateLocation(id,replace=false){
  const u=new URL(location.href);
  u.search=id?'?'+new URLSearchParams({project:id}).toString():'';
   if(readOnlyPreview)u.searchParams.set('preview','read-only');
  u.hash='';
  if(u.pathname+u.search!==location.pathname+location.search)history[replace?'replaceState':'pushState']({project:id},'',u.pathname+u.search);
 }
 function detailUrl(id,p){return href(id,p?'?'+new URLSearchParams({path:p}):'')}
 const search=el('projectSearch'),clearSearch=el('clearProjectSearch');
 let entries=[];
 function filterProjects(){
  const query=search.value.trim();
  clearSearch.hidden=!search.value;
  const match=projectMatcher(query);
  let visible=0;
  for(const {row,title,file,name,path} of entries){
   const a=match(name),b=match(path);
   row.hidden=!!query&&a.length===1&&b.length===1;
   if(row.hidden)continue;
   visible++;
   for(const [label,parts] of [[title,a],[file,b]]){
    if(parts.length===1&&!label.firstElementChild)continue;
    label.replaceChildren(...parts.map((part,i)=>i%2?mk('mark',part):part));
   }
  }
  el('projectNoMatch').hidden=!entries.length||visible>0;
 }
 search.addEventListener('input',filterProjects);
 clearSearch.addEventListener('click',()=>{search.value='';filterProjects();search.focus()});
 search.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing&&search.value){e.preventDefault();clearSearch.click()}
 });
 let portalData;
 function renderPortal(d){
  portalData=d;
  listEpoch++;projects=d.projects;
  entries=[];const rows=el('projectRows');rows.replaceChildren();
  if(!projects.length){rows.append(mk('p',tr('Create a project to add your .tex files, figures and references.'),'portal-empty'))}
  for(const p of projects){
   const r=mk('div',undefined,'project-row');r.setAttribute('role','listitem');
   const open=action('',guarded(()=>enter(p.id)),'project-main');
   const title=mk('strong',p.title),file=mk('small',p.main||tr('No main file selected'));
   open.append(title,file);
   entries.push({row:r,title,file,name:p.title,path:p.main||''});
   const updated=mk('span',day(p.updated),'project-time');
   let pdf=mk('span',tr('No PDF'),'no-pdf');
   if(p.proof){
    pdf=mk('a',undefined,'project-pdf');pdf.href=proofHref(p.id,p.proof.id,'pdf');pdf.setAttribute('download','');pdf.title=tr('Download main PDF');
    pdf.append(icon('pdfdownload'));
    if(Number(p.proof.sourceVersion)!==Number(p.sourceVersion))pdf.title+=tr(' (previous version, source files have changed)');
   }
   if(p.proof)pdf.setAttribute('aria-label',pdf.title+' '+p.title);
   r.append(open,updated,pdf);rows.append(r);
  }
  filterProjects();
  el('totalUsage').textContent=bytes(Number(d.bytes)||0);
   el('newProject').disabled=readOnlyPreview;
  note(projects.length?'':'');
 }
 async function portal({pop=false}={}){
  saveView(true);abandonArchive();generation++;attempted='';selected=null;path=null;proof=null;reader.drop();annotations.selectDocument(null,null);
  switchScreen('portal');el('projectTitle').textContent='OwnRefine';el('projectSwitch').removeAttribute('title');document.title='OwnRefine';
  if(!pop)updateLocation(null);
  renderPortal(await json('/api/projects'));
 }
 function renderState(){
  if(!selected)return;
  const p=selected.project, displayed=selected.proofs.find(q=>q.path===path);
  if(titleText.textContent!==p.title){titleText.textContent=p.title;fitTitle()}document.title=p.title+' (OwnRefine)';
  el('projectSwitch').title=tr('Switch project: ')+p.title;
  el('historyReader').hidden=!archived&&!archivePending;
  el('historyLabel').textContent=archivePending?tr('Opening earlier proof…'):archived?.kind==='note'?tr('Annotated original')+(archived.temporary?tr(' (temporary proof)'):''):archived?.temporary?tr('Earlier proof (temporary build)'):tr('Earlier proof');
   el('compile').disabled=readOnlyPreview||!path||!session?.canCompile||compiling||!!archived||!!archivePending||!!compileProbe;
   el('compile').title=readOnlyPreview?tr('Compilation is disabled in read-only preview'):archived?tr('Return to the latest proof to compile'):session?.canCompile?tr('Check the source files and compile if needed'): tr('The LaTeX runtime has not been configured');
  el('forceCompile').disabled=el('compile').disabled;
  el('download').toggleAttribute('hidden',!displayed||!!archived?.temporary);
  if(!path)reader.phase('static',tr('No main file'));
  else if(archived)reader.phase('static',archived.kind==='note'?tr('Annotated original'):tr('Earlier proof'));
  else if(compiling)reader.phase('building',runningBatch?tr('Compiling notes'):runningForce?tr('Recompiling'):tr('Compiling'));
  else if(compileProbe)reader.phase('checking',tr('Checking source files'));
  else if(compileNotice?.id===p.id&&compileNotice.path===path&&compileNotice.version===Number(p.sourceVersion)&&compileNotice.error)reader.error(compileNotice.error);
  else if(!displayed||Number(displayed.sourceVersion)!==Number(p.sourceVersion))reader.phase('dirty',displayed?tr('Changes to compile'):tr('Not compiled yet'));
  else if(compileNotice?.id===p.id&&compileNotice.path===path&&compileNotice.version===Number(p.sourceVersion)&&compileNotice.reused)reader.phase('ready',tr('Source unchanged, PDF reused'));
  else if(compileNotice?.id===p.id&&compileNotice.path===path&&compileNotice.version===Number(p.sourceVersion)&&compileNotice.forced)reader.phase('ready',tr('Recompiled'));
  else reader.phase('ready',tr('Proof synced'));
  el('emptyProofText').textContent=!path?tr('Upload your files under Files and choose a main .tex file.'):session?.canCompile?tr('Click Compile to generate a PDF.'):tr('The online compiler is unavailable.');
 }
 function lastView(id,p,server){
  if(!p)return null;const local=storageGet(key(id,p))??storageGet('paper-proof-view:'+id+':'+p);
  return local?.ts>server?.ts?local:server||local||null;
 }
 async function loadProof(restore=null,opening=null){
  if(!selected)return;
  const id=getCurrent(), selPath=path, gen=generation;
  const item=selected.proofs.find(p=>p.path===selPath);
  if(!item){if(proof){proof=null;reader.drop()}el('noProof').hidden=false;return}
  const showRevisions=selPath===selected.project.main;
  if(archived&&archived.path===selPath)return;
  if(archived){abandonArchive();proof=null}
  if(item.id===proof?.id&&proof.showRevisions===showRevisions)return;
  const initial=opening?.meta?.id===item.id&&opening.meta.path===selPath&&opening.bytes?opening:null;
  const meta=initial?{...initial.meta}:await json(proofHref(id,item.id,'json'));
  if(!showRevisions){meta.diff=[];meta.attachmentDiff=[];delete meta.annotationRevision;delete meta.proofRevision;meta.revisionsHidden=true;}
  if(gen!==generation||id!==getCurrent()||selPath!==path||archived)return;
  const alive=()=>gen===generation&&id===getCurrent()&&selPath===path&&!archived;
  const repair=showRevisions&&needsDisplayDiff(meta);
  const viewMeta={...meta,...repair?{diff:[],textDiffPending:true}:{},rev:item.id,live:true,phase:'ready',prev:!!meta.prev,prevCount:meta.prevCount??0};
  const location=proofHref(id,item.id,'content');
  try{await reader.display(viewMeta,initial?.bytes??location,restore,alive,initial?.timing);}
  catch(e){if(!initial||!alive())throw e;await reader.display(viewMeta,location,restore,alive);}
  if(alive()){
   proof={...item,showRevisions,batch:meta.annotationRevision?.batch};el('noProof').hidden=true;
   if(repair)repairStoredRevision(id,item.id,selPath,meta,alive);
  }
 }
 async function loadOpening(id,choose,started){
  const url=openingUrl(id,choose), consumerReadyAt=performance.now();
  try{
   const early=await takeOpening(url,started===0);
   let request,headerAt,encoded,downloadedAt;
   if(early){
    if(early.status<200||early.status>=300)throw new ApiError(early.status,tr('Could not open project (')+early.status+(tr('closeParen')));
    ({request,headerAt,text:encoded,downloadedAt}=early);
   }else{
    request=performance.now();
    const response=await api(url);headerAt=performance.now();
    encoded=await response.text();downloadedAt=performance.now();
   }
   const decodeStart=performance.now();
   const {canCompile,initialProof,bytes:base64,...info}=JSON.parse(encoded);
   if(!info.project||!Array.isArray(info.proofs)||typeof canCompile!=='boolean')throw Error(tr('Incomplete project information'));
   const bytes=base64&&initialProof?fromBase64(base64):null,decodeMs=performance.now()-decodeStart;
   return {info,canCompile,opening:bytes?{bytes,meta:initialProof,timing:{started,request,headerAt,downloadedAt,decodeMs,consumerReadyAt}}:null};
  }catch(e){
   if(e.status===401||e.status===403)throw e;
   const [info,access]=await Promise.all([json(detailUrl(id,choose)),json('/api/session')]);
   return {info,canCompile:access.canCompile,opening:null};
  }
 }
 async function enter(id,{pop=false,choose,started=performance.now()}={}){
  saveView(true);abandonArchive();const g=++generation;openingTurn=g;
  reader.preparePdf();
  try{
   const {info,canCompile,opening}=await loadOpening(id,choose,started);
   if(g!==generation)return;
   session={...session,canCompile};
   selected=info;path=choose&&info.files.some(f=>f.path===choose)?choose:info.project.main;
   lastRoot=info.project.main;proof=null;attempted='';reader.drop();annotations.selectDocument(id,path);
   if(!projects.length)void warmProjects().catch(()=>{});
   switchScreen('reader');if(!pop)updateLocation(id);
   reader.switchTab(path?'outline':'files');
   renderState();panel();el('noProof').hidden=true;
   if(opening?.timing)opening.timing.current=Number(opening.meta.sourceVersion)===Number(info.project.sourceVersion);
   await loadProof(lastView(id,path,info.view?.path===path?info.view:null),opening);
   if(g===generation){await annotations.refresh();maybeCompile()}
  }finally{if(openingTurn===g)openingTurn=0;}
 }
 async function refresh({doCompile=false}={}){
  if(!selected)return;
  if(inFlight){await inFlight;if(doCompile)maybeCompile();return;}
  const id=getCurrent(), gen=generation, currentPath=path;
  const job=(async()=>{
   const info=await json(detailUrl(id,currentPath));
   if(gen!==generation||id!==getCurrent())return;
   const changed=info.project.sourceVersion!==selected.project.sourceVersion||info.project.main!==selected.project.main||info.project.title!==selected.project.title;
   selected=info;
   if(lastRoot===path&&info.project.main!==lastRoot||!path||!info.files.some(f=>f.path===path)){
    if(path!==info.project.main){saveView(true);abandonArchive();path=info.project.main;proof=null;reader.drop();annotations.selectDocument(id,path);generation++;attempted='';await loadProof(lastView(id,path,null));}
   }
   lastRoot=info.project.main;renderState();if(changed)panel();await loadProof();await annotations.refresh();
  })();
  inFlight=job;
  try{await job;}finally{if(inFlight===job)inFlight=null;}
  if(doCompile)maybeCompile();
 }
 function maybeCompile(){
   if(readOnlyPreview||uploadingFiles||archived||archivePending||temporaryBusy||compileProbe)return;
  if(screen==='reader'&&!compiling&&!editingFile&&session?.canCompile&&path){
   const batch=annotations.current();
   if(batch?.status==='staged'){
    const key=getCurrent()+':'+batch.id+':'+batch.stamp;
    if(key!==lastBatchAttempt){lastBatchAttempt=key;runAnnotationCompile(batch).catch(notify)}
    return;
   }
  }
  const prior=selected?.proofs.find(p=>p.path===path);
  if(screen!=='reader'||compiling||editingFile||!session?.canCompile||!path||Number(prior?.sourceVersion)===Number(selected?.project.sourceVersion))return;
  const stamp=getCurrent()+':'+path+':'+selected.project.sourceVersion;
  if(stamp===attempted)return;
  attempted=stamp;runCompile().catch(notify);
 }
 async function sourceMaterial(current,id,oldProof){
  const material=Object.create(null);
  const inputs=current.files.filter(f=>!/\.(?:aux|out|log|toc|synctex(?:\.gz)?)$/i.test(f.path));
  if(inputs.reduce((n,f)=>n+Number(f.bytes),0)>100*1024*1024)throw Error(tr('The project exceeds the 100 MB browser compilation limit.'));
  const loaded=new Array(inputs.length);
  let next=0, failed=false;
  await Promise.all(Array.from({length:Math.min(inputs.length,8)},async()=>{
   while(!failed&&next<inputs.length){
    const i=next++,f=inputs[i];
    try{loaded[i]=await sourceFile(id,f,oldProof)}catch(e){failed=true;throw e}
   }
  }));
  inputs.forEach((f,i)=>material[f.path]=loaded[i]);
  return material;
 }
 function sourceFile(id,f,oldProof){
  return sourceCache.get(id,f,async()=>decodeEnvelope(await api(oldProof?proofSources(id,oldProof,f.path):fileDataHref(id,f.path)),f.etag));
 }
 async function baselinePdf(id,rid){
  const loaded=await reader.proofBytes(rid);
  return loaded??decodeEnvelope(await api(proofHref(id,rid,'content')));
 }
 async function snapshotText(projectId,rid,main){
  try{return [new TextDecoder().decode(await decodeEnvelope(await api(proofSources(projectId,rid,main))))];}catch{return [];}
 }
 async function alignedRevision(projectId,rid,main,meta,currentBytes,original){
   const key=projectId+':'+rid+(original?':'+original.id:'');
   let task=repairedRevisions.get(key);
   if(!task){
    if(repairedRevisions.size>=6)repairedRevisions.delete(repairedRevisions.keys().next().value);
    task=(async()=>{
     const {proof:basis}=await json(proofHref(projectId,rid,'basis'));
     if(!basis||basis.path!==main||original&&basis.id!==original.id)return null;
     // The earlier PDF may already have expired from storage. In that case
     // use the same layout-verified temporary PDF that the reader just saw.
     const shown=original?.shown;
     const [before,after,oldText,newText,stateBefore,stateAfter,{compareProofPdfs}]=await Promise.all([
      shown?.bytes??api(proofHref(projectId,basis.id,'content')).then(r=>decodeEnvelope(r)),currentBytes?Promise.resolve(currentBytes):baselinePdf(projectId,rid),
      snapshotText(projectId,basis.id,main),snapshotText(projectId,rid,main),
      json(proofHref(projectId,basis.id,'state')).catch(()=>null),json(proofHref(projectId,rid,'state')).catch(()=>null),import('./pdf-text.mjs')]);
     const digest=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
     if((!shown?.temporary&&await digest(before)!==basis.pdfHash)||(meta.pdfHash&&await digest(after)!==meta.pdfHash))return null;
     return compareProofPdfs(before,after,{sourceBefore:oldText,sourceAfter:newText,stateBefore,stateAfter,captureOrigins:!!original});
    })().catch(()=>{repairedRevisions.delete(key);return null;});
    repairedRevisions.set(key,task);
   }
   return task;
 }
 async function repairStoredRevision(projectId,rid,main,meta,stillHere,currentBytes,original){
  if(!needsDisplayDiff(meta))return;
  const run=async()=>{
   if(!stillHere())return;
   const diff=await alignedRevision(projectId,rid,main,meta,currentBytes,original);
   if(stillHere())reader.replaceRevisionOverlay(rid,diff??meta.diff??[],!diff);
  };
  // Never delay the exact base PDF or its restored first screen. No LaTeX,
  // uploads or draft writes are needed to present a corrected older overlay.
  const go=()=>run().catch(()=>{if(stillHere())reader.replaceRevisionOverlay(rid,meta.diff??[],true)});
  if(original)return go(); // An explicit annotation jump needs the final marks.
  if(window.requestIdleCallback)window.requestIdleCallback(go,{timeout:850});else setTimeout(go,0);
 }
 async function compilationContext(projectId,prior){
  const compileContext=stateContext(projectId,prior?.id);
  if(!prior)return {compileContext};
  const priorMeta=await json(proofHref(projectId,prior.id,'json'));
  return {compileContext,priorMeta,loadPriorFiles:async()=>sourceMaterial(await json(proofSources(projectId,prior.id)),projectId,prior.id)};
 }
 function stateContext(projectId,baseProofId){
  const state=baseProofId?json(proofHref(projectId,baseProofId,'state')).catch(()=>null):null;
  return {projectId,baseProofId,loadPriorState:state?()=>state:null};
 }
 async function runAnnotationCompile(batch){
  const start=generation,current=selected,id=getCurrent(),main=path,root=href(id,'/annotations/'+batch.id+'/');
  let committed=false;
  compiling=runningBatch=true;renderState();
  try{
   const {plan,batch:live}=await json(root+'proposal');
   if(live.stamp!==batch.stamp||Number(current.project.sourceVersion)!==live.baseVersion||!current.proofs.some(p=>p.id===live.baseProof&&p.path===main))
    throw Error(tr('The original changed elsewhere. No changes were saved.'));
   const started=performance.now();
   const [material,old,options,{compileCloudProof}]=await Promise.all([sourceMaterial(current,id),baselinePdf(id,live.baseProof),compilationContext(id,{id:live.baseProof}),compiler()]),hashes=[];
   options.sourceBefore=Object.entries(material).filter(([name])=>/\.tex$/i.test(name)).map(([,bytes])=>new TextDecoder().decode(bytes));
   for(const f of plan.files){
    if(!material[f.path])throw Error(tr('Missing source file: ')+f.path);
    const altered=reviseText(f.path,material[f.path],plan.replacements);
    const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',altered))].map(n=>n.toString(16).padStart(2,'0')).join('');
    if(sha!==f.sha)throw Error(tr('Patch base mismatch: ')+f.path);
    hashes.push({path:f.path,sha});material[f.path]=altered;
   }
   const readSeconds=(performance.now()-started)/1000;
   const result=await compileCloudProof(material,main,old,options);
   result.meta.readSeconds=readSeconds;
   const form=new FormData();form.set('stamp',String(live.stamp));form.set('hashes',JSON.stringify(hashes));
   form.set('meta',JSON.stringify(result.meta));form.set('pdf',new Blob([result.pdf],{type:'application/pdf'}),'proof.pdf');
   if(result.state)form.set('state',JSON.stringify(result.state));
   await api(root+'commit',{method:'POST',body:form});committed=true;
   if(start===generation&&getCurrent()===id&&path===main){
    await refresh();
    reader.toast(counted(batch.count,' notes merged into one revision. Reading position preserved.'));
   }
  }catch(e){
   if(!committed){
    const reason=String(e.message||e).slice(0,750);
    await send(root+'fail','POST',{stamp:batch.stamp,error:reason}).catch(()=>{});
    if(start===generation&&getCurrent()===id&&path===main){
     await refresh().catch(()=>{});reader.toast(tr('Could not publish this batch. Check its status under Notes.'));
    }
   }
  }finally{compiling=runningBatch=false;renderState();}
 }
 async function runCompile(){
  if(!selected||!path||compiling||uploadingFiles||archived||archivePending||temporaryBusy||compileProbe)return;
  if(!session?.canCompile){reader.toast(tr('The compiler is unavailable. You can keep reading the current PDF.'));return}
  const current=selected,start=generation,id=getCurrent(),main=path,sourceVersion=Number(current.project.sourceVersion);
  const prior=current.proofs.find(p=>p.path===main);
  if(Number(prior?.sourceVersion)===sourceVersion)return;
  attempted=id+':'+main+':'+sourceVersion;compileNotice=null;compiling=true;renderState();
  try{
   const started=performance.now();
   const [material,old,options,{compileCloudProof},sourceBefore]=await Promise.all([sourceMaterial(current,id),prior?baselinePdf(id,prior.id):null,compilationContext(id,prior),compiler(),prior?snapshotText(id,prior.id,main):[]]);
   options.sourceBefore=sourceBefore;
   const readSeconds=(performance.now()-started)/1000;
   const result=await compileCloudProof(material,main,old,options);
   result.meta.readSeconds=readSeconds;
   const form=new FormData();form.append('path',main);form.append('sourceVersion',String(sourceVersion));
   form.append('meta',JSON.stringify({...result.meta,prev:!!prior,prevCount:result.prevCount}));
   form.append('pdf',new Blob([result.pdf],{type:'application/pdf'}),'proof.pdf');
   if(result.state)form.set('state',JSON.stringify(result.state));
   await api(href(id,'/proof'),{method:'POST',body:form});
   if(start===generation&&getCurrent()===id&&path===main){await refresh();reader.toast(tr('New proof synced. Reading position preserved.'))}
  }catch(e){
   if(start===generation&&getCurrent()===id){
    if(e.status===409||e.status===412){attempted='';reader.toast(tr('Files changed. The latest version will compile shortly.'))}
    else{
     const error=tr('Compilation failed: ')+localError(String(e.message||e)).slice(0,900);
     compileNotice={id,path:main,version:sourceVersion,error};reader.error(error);
    }
   }
  }finally{
   compiling=false;renderState();
  }
 }
 async function requestCompile(){
  if(!selected||!path||compiling||compileProbe||archived||archivePending||uploadingFiles||temporaryBusy)return;
  if(annotations.current()?.status==='staged'){lastBatchAttempt='';maybeCompile();return;}
  const id=getCurrent(),main=path,gen=generation,turn={};
  const samePage=()=>id===getCurrent()&&main===path&&gen===generation;
  compileProbe=turn;renderState();let needsCompile=false;
  try{
   const status=await json(href(id,'/compile-status?'+new URLSearchParams({path:main})));
   if(!samePage())return;
   const current=Number(status.sourceVersion), saved=status.proofId&&Number(status.proofVersion)===current;
   if(saved){
    if(proof?.id!==status.proofId||selected.project.sourceVersion!==current)await refresh();
    if(samePage()){
     compileNotice={id,path:main,version:current,reused:true};
     reader.toast(tr('Source unchanged. Using the saved proof.'));
    }
   }else{
    if(selected.project.sourceVersion!==current)await refresh();
    needsCompile=samePage();
   }
  }finally{if(compileProbe===turn){compileProbe=null;renderState()}}
  if(needsCompile){
   if(annotations.current()?.status==='staged'){lastBatchAttempt='';maybeCompile();}
   else await runCompile();
  }
 }
 async function forceRecompile(){
  if(!selected||!path||compiling||compileProbe||archived||archivePending||uploadingFiles||temporaryBusy||!session?.canCompile)return;
  if(annotations.current()?.status==='staged'){reader.toast(tr('Wait for the current notes to compile before recompiling.'));return;}
  const id=getCurrent(),main=path,gen=generation,turn={},started=performance.now();
  const samePage=()=>id===getCurrent()&&main===path&&gen===generation;
  compileProbe=turn;renderState();
  let buildChanged=false;
  try{
   const status=await json(href(id,'/compile-status?'+new URLSearchParams({path:main})));
   if(!samePage())return;
   const version=Number(status.sourceVersion);
   if(selected.project.sourceVersion!==version)await refresh();
   if(!samePage())return;
   if(!status.proofId||Number(status.proofVersion)!==version){buildChanged=true;}
   else{
    compileProbe=null;compileNotice=null;runningForce=compiling=true;renderState();
    const inputStart=performance.now();
    const context=stateContext(id,status.proofId);
    let inputMs;
    const [material,[{checkRecompiledProof},engineMs]]=await Promise.all([sourceMaterial(selected,id).then(files=>{inputMs=performance.now()-inputStart;return files}),readyCompiler()]);
    const {pages,timing}=await checkRecompiledProof(material,main,context);
    if(samePage()){
     compileNotice={id,path:main,version,forced:true};
     reader.completedCheck({rev:status.proofId,pages,inputMs,wallMs:performance.now()-started,...timing,engineMs});
     reader.toast(tr('LaTeX finished: ')+pages+tr(' pages. Source files and saved proofs are unchanged.'));
    }
   }
  }finally{
   if(compileProbe===turn)compileProbe=null;
   if(runningForce){runningForce=false;compiling=false;}
   renderState();
  }
  if(buildChanged&&samePage())await runCompile();
 }
 function saveView(immediately=false){
   if(readOnlyPreview||screen!=='reader'||!getCurrent()||!path||!proof||archived)return;
  const xy=reader.view();if(!xy)return;
  const id=getCurrent(), state={path,...xy,ts:Date.now()};storageSet(key(id,path),state);
  unsaved={id,state};clearTimeout(viewTimer);
  if(immediately){const job=unsaved;unsaved=null;fetch(href(job.id,'/view'),{method:'PATCH',body:JSON.stringify(job.state),headers:{'Content-Type':'application/json'},keepalive:true,credentials:'same-origin'}).catch(()=>{})}
  else viewTimer=setTimeout(()=>{const j=unsaved;unsaved=null;if(j)send(href(j.id,'/view'),'PATCH',j.state).catch(()=>{})},550);
 }
 reader.stage.addEventListener('scroll',()=>saveView(),{passive:true});
 addEventListener('pagehide',()=>saveView(true));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)saveView(true)});
 function showProjectForm(){
  el('projectName').value='';el('projectDialog').showModal();el('projectName').focus();
 }
 el('projectForm').addEventListener('submit',e=>{
  e.preventDefault();
  guarded(async()=>{
   const save=el('saveProject');save.disabled=true;
   try{
    const {project}=await send('/api/projects','POST',{title:el('projectName').value});
    el('projectDialog').close();await enter(project.id);
   }finally{save.disabled=false}
  })()
 });
 function openEditor(f){
  const id=getCurrent();
  guarded(async()=>{
   const raw=await sourceFile(id,f);
   if(id!==getCurrent())return;
   const original=new TextDecoder('utf-8',{fatal:true}).decode(raw);
   el('sourceText').value=original;editingFile={...f,id,original:el('sourceText').value};
   el('fileLabel').textContent=f.path;el('editHint').textContent=tr('Saving creates a new proof and keeps the previous PDF.');el('editSource').showModal();el('sourceText').focus();
  })()
 }
 el('closeEditor').onclick=()=>el('editSource').close();
 el('editSource').addEventListener('close',()=>{editingFile=null});
 el('saveSource').onclick=guarded(async()=>{
  if(!editingFile)return;
  const f=editingFile,b=el('saveSource');b.disabled=true;
  try{
   if(f.original===el('sourceText').value){el('editSource').close();editingFile=null;reader.toast(tr('Source unchanged. No need to recompile.'));return;}
   await api(fileHref(f.id,f.path),{method:'PUT',headers:{'If-Match':f.etag,'Content-Type':'text/plain;charset=UTF-8'},body:el('sourceText').value});
   el('editSource').close();editingFile=null;
   await refresh({doCompile:true});panel();reader.toast(tr('Project file saved.'))
  }catch(e){
   el('editHint').textContent=e.status===412?tr('The file changed elsewhere. Copy your edits before reopening it.'):e.message;
  }finally{b.disabled=false}
 });
 async function upload(input,dir){
  if(!getCurrent()||uploadingFiles)return;
  const id=getCurrent(), files=[...input.files];input.value='';
  if(!files.length)return;
  const known=new Map(selected.files.map(f=>[f.path,f]));
  const entries=files.map(f=>({f,path:dir&&f.webkitRelativePath?f.webkitRelativePath.split('/').slice(1).join('/'):f.name}));
  const knownReplacements=entries.filter(e=>known.has(e.path));
  if(knownReplacements.length){
   const matches=knownReplacements.slice(0,3).map(e=>e.path).join(tr('listSeparator'));
   if(!window.confirm(tr('Replace ')+knownReplacements.length+tr(' existing files (')+matches+(knownReplacements.length>3?tr(' and more'):'')+tr(')? The selected files will be saved together in one revision.')))return;
   const body=new FormData();
   body.set('manifest',JSON.stringify(entries.map(e=>({path:e.path,etag:known.get(e.path)?.etag??null}))));
   entries.forEach((e,i)=>body.set('file'+i,e.f));
   uploadingFiles=true;
   try{
    await api(href(id,'/file-batch'),{method:'POST',body});
    reader.toast(tr('Saved ')+counted(entries.length,' files together.'));
   }finally{uploadingFiles=false;}
   await refresh({doCompile:true});panel();return;
  }
  let n=0, report=[];
  uploadingFiles=true;
  try{
   for(const {f,path:p} of entries){
    try{await api(fileHref(id,p),{method:'PUT',body:f,headers:{'If-None-Match':'*','Content-Type':'application/octet-stream'}});n++}catch(e){report.push(p+tr('colonSeparator')+e.message)}
   }
  }finally{uploadingFiles=false;}
  await refresh({doCompile:!report.length});panel();
  reader.toast(tr('Uploaded ')+counted(n,' files')+(report.length?'\n'+report.slice(0,2).join('\n'):''));
 }
 el('confirmAction').onclick=guarded(async()=>{
  if(!fileConfirm)return;const {id,f}=fileConfirm;fileConfirm=null;el('confirmFile').close();
  await api(fileHref(id,f.path),{method:'DELETE',headers:{'If-Match':f.etag}});await refresh({doCompile:true});panel();reader.toast(tr('Deleted ')+f.path);
 });
 let deletion=null,deleting=false;
 const deleteDialog=el('deleteProjectDialog'),deleteInput=el('deleteProjectInput'),deleteSubmit=el('confirmProjectDelete'),deleteCancel=el('cancelProjectDelete'),deleteStatus=el('deleteProjectStatus');
 function renderDeleteConfirm(){
  deleteInput.disabled=deleting;deleteCancel.disabled=deleting;
  deleteSubmit.disabled=deleting||!deletion||deleteInput.value!==deletion.title;
  deleteSubmit.textContent=tr(deleting?'Deleting project…':'Delete project');
 }
 function confirmProjectDelete(p){
  if(readOnlyPreview||deleting)return;
  deletion={id:p.id,title:p.title};
  el('deleteProjectName').textContent=p.title;deleteInput.value='';deleteStatus.textContent='';deleteStatus.hidden=true;
  renderDeleteConfirm();deleteDialog.showModal();deleteInput.focus();
 }
 deleteInput.addEventListener('input',renderDeleteConfirm);
 deleteCancel.onclick=()=>deleteDialog.close();
 deleteDialog.addEventListener('cancel',e=>{if(deleting)e.preventDefault()});
 deleteDialog.addEventListener('close',()=>{if(!deleting)deletion=null});
 el('deleteProjectForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(deleting||!deletion||getCurrent()!==deletion.id||deleteInput.value!==deletion.title)return;
  const {id,title}=deletion;deleting=true;renderDeleteConfirm();deleteStatus.hidden=true;
  try{
   await send(href(id),'DELETE',{confirm_title:title});
   settingsDrafts.delete(id);expandedFileFolders.delete(id);unsaved=null;clearTimeout(viewTimer);
   // Avoid saving a new bookmark for the deleted project during portal transition.
   if(getCurrent()===id)selected=null;
   deleting=false;deleteDialog.close();
   await portal();note(tr('Project deleted.'));
  }catch(e){
   deleteStatus.textContent=e.message;deleteStatus.hidden=false;
  }finally{deleting=false;renderDeleteConfirm()}
 });
 function renderSettings(host){
  host.replaceChildren();
  if(!selected)return;
  const {project:p,files}=selected, id=p.id;
  let draft=settingsDrafts.get(id);if(!draft){draft={};settingsDrafts.set(id,draft)}
  const form=mk('form',undefined,'project-settings');
  const title=mk('input');title.id='settingsName';title.type='text';title.required=true;title.maxLength=120;title.autocomplete='off';title.value=draft.title??p.title;
  const main=mk('select');main.id='settingsMain';
  if(!p.main)main.append(new Option(tr('Select a .tex file'),''));
  const candidates=files.filter(f=>/\.tex$/i.test(f.path));
  for(const f of candidates)main.append(new Option(f.path,f.path));
  main.value=draft.main??p.main??'';
  if(!main.value&&p.main){main.value=p.main;delete draft.main}
  const tLabel=mk('label',tr('Project name')),mLabel=mk('label',tr('Main file'));
  tLabel.append(title);mLabel.append(main);
  const footer=mk('div',undefined,'project-settings-actions'), save=mk('button',tr('Save'),'solid');save.type='submit';
  const status=mk('p',draft.error||'','settings-status');status.setAttribute('role','status');
  footer.append(save,status);form.append(tLabel,mLabel,footer);host.append(form);
  const appearance=document.querySelector('#portal .preferences').cloneNode(true);
  appearance.querySelector('[data-language]').value=locale;
  appearance.querySelector('select').value=document.documentElement.dataset.appearance;
  host.append(appearance);
  const danger=mk('section',undefined,'project-delete-section');
  const erase=action(tr('Delete project'),()=>confirmProjectDelete(p),'danger');
  erase.disabled=readOnlyPreview||deleting;
  danger.append(erase);host.append(danger);
  function renderSave(){
   title.disabled=!!draft.saving;main.disabled=!!draft.saving||!candidates.length;
   save.disabled=!!draft.saving||!title.value.trim()||(title.value.trim()===p.title&&main.value===(p.main||''));
   save.textContent=draft.saving?tr('Saving…'):tr('Save');
  }
  function change(){
   const now=selected?.project?.id===id?selected.project:p;
   draft.title=title.value===now.title?undefined:title.value;
   draft.main=main.value===(now.main||'')?undefined:main.value;
   status.textContent=draft.error='';renderSave();
  }
  title.addEventListener('input',change);main.addEventListener('change',change);renderSave();
  form.addEventListener('submit',async e=>{
   e.preventDefault();
   if(getCurrent()!==id||draft.saving)return;
   const now=selected.project, name=title.value.trim(), next=main.value, changes={};
   if(name&&name!==now.title)changes.title=name;
   if(next&&next!==now.main)changes.main=next;
   if(!Object.keys(changes).length)return;
   draft.saving=true;draft.error='';renderSave();
   try{
    await send(href(id),'PATCH',changes);
    settingsDrafts.delete(id);
    if(getCurrent()===id){await refresh({doCompile:true});reader.toast(tr('Settings saved.'))}
   }catch(e){draft.error=e.message}
   finally{
    draft.saving=false;
    if(getCurrent()===id&&reader.currentTab()==='settings')renderSettings(host);
   }
  });
 }
 async function readHistorical(projectId,rid,main,guard){
  const started=performance.now();
  const stored=temporaryProofs.get(rid);
  if(stored)return stored;
  const [meta,available]=await Promise.all([json(proofHref(projectId,rid,'json')),
   api(proofHref(projectId,rid,'content')).then(r=>decodeEnvelope(r)).catch(e=>{if(e.status===404)return null;throw e;})]);
  if(meta.path!==main)throw Error(tr('No earlier proof found for this document.'));
  if(!guard())return null;
  if(available)return {meta,bytes:available,temporary:false};
   if(readOnlyPreview)throw Error(tr('No PDF was retained. Exit read-only preview to try a temporary build.'));
  if(!session?.canCompile)throw Error(tr('Only earlier source files are available. Cannot compile a preview right now.'));
  if(!meta.layoutHash||!meta.layoutEngine)throw Error(tr('The PDF and layout information needed to locate this change are unavailable.'));
  while(guard()&&(compiling||temporaryBusy))await new Promise(r=>setTimeout(r,150));
  if(!guard())return null;
  temporaryBusy=true;
  try{
   el('historyLabel').textContent=tr('Building a temporary proof…');
   const context=stateContext(projectId,rid);
   const inputStart=performance.now();
   let inputMs;
   const material=async()=>sourceMaterial(await json(proofSources(projectId,rid)),projectId,rid);
   const [oldFiles,[{rebuildHistoricalProof},engineMs]]=await Promise.all([material().then(files=>{inputMs=performance.now()-inputStart;return files}),readyCompiler()]);
   if(!guard())return null;
   const {pdf:bytes,timing}=await rebuildHistoricalProof(oldFiles,main,meta,context);
   const out={meta:{...meta,pdfHash:undefined,historicalTiming:{...timing,inputMs,engineMs,wallMs:performance.now()-started}},bytes,temporary:true};
   if(guard()&&bytes.byteLength<=9*1024*1024){
    if(temporaryProofs.size>=2)temporaryProofs.delete(temporaryProofs.keys().next().value);
    temporaryProofs.set(rid,out);
   }
   return out;
  }finally{temporaryBusy=false;}
 }
 async function openHistory({id,kind,key,note,batch,fromNote}){
  const p=getCurrent(),main=path,g=generation,l=selected?.proofs.find(q=>q.path===main);
  if(!p||!id||!l||kind==='revision'&&main!==selected.project.main)return false;
  const t=++archiveTurn;
  const guard=()=>g===generation&&t===archiveTurn&&p===getCurrent()&&path===main;
  const jumpNote=note?{...note,batchId:batch.id,archived:true,openRevision:batch.resultProof&&main===selected.project.main?guarded(async()=>{
    if(archived?.kind!=='note'||archived.id!==note.proof||g!==generation||p!==getCurrent()||path!==main)return;
    await openHistory({kind:'revision',id:proof?.batch===batch.id?proof.id:batch.resultProof,key:batch.id,fromNote:note});
  }):null}:null;
  if(archived?.id===id&&archived.kind===kind&&jumpNote){archivePending=0;renderState();return reader.annotation(jumpNote,true)}
  archivePending=t;renderState();
  const previous=archived;
  try{
   const result=await readHistorical(p,id,main,guard);
   if(!result||!guard())return false;
   const bookmark=previous?.bookmark??reader.view();
   if(!previous)saveView(true);
   const latest=kind==='revision'&&selected.proofs.find(q=>q.path===main)?.id===id;
   archived=latest?null:{id,kind,path:main,bookmark,temporary:result.temporary,shown:note?result:null};
   const next={...result.meta};
   if(note){next.diff=[];next.attachmentDiff=[];next.annotationHistoryView=true;delete next.annotationRevision;delete next.proofRevision;}
   else next.proofRevision??={id:key};
   const repair=!note&&needsDisplayDiff(next);
   await reader.display({...next,diff:repair?[]:next.diff??[],textDiffPending:repair,historical:!latest,rev:id,live:true,phase:'ready'},result.bytes,null,guard);
   if(!guard())return false;
   if(latest)proof={...l,showRevisions:true,batch:next.annotationRevision?.batch};
   if(jumpNote&&!reader.annotation(jumpNote,true))throw Error(tr('Could not locate the original selection.'));
   if(!jumpNote){reader.annotation(null);annotations.clearArchiveChoice();}
   const stillHere=()=>guard()&&(latest?!archived&&proof?.id===id:archived?.id===id);
   if(fromNote)reader.switchTab('diff');
   if(repair)await repairStoredRevision(p,id,main,next,stillHere,result.bytes,fromNote?previous:null);
   if(fromNote&&stillHere()){
    // A duplicate phrase or a very small edit needs the original position.
    // Both documents are already open; do not recompile or persist anything.
    const linked=next.diff?.some(edit=>edit.noteId===fromNote.id);
    const aligned=repair||linked?null:await alignedRevision(p,id,main,next,result.bytes,previous);
    if(stillHere()&&reader.visitAnnotation(id,fromNote,aligned)===false)
     reader.toast(tr('Revision opened. Could not locate the change for this note.'));
   }
   return true;
  }catch(e){if(guard())archived=previous;throw e}
  finally{if(archivePending===t){archivePending=0;if(guard())renderState();}}
 }
 function showArchivedNote(note,batch){return openHistory({kind:'note',id:note.proof,note,batch});}
 function showArchive(item){return openHistory({...item,kind:'revision'});}
 async function returnLatest(){
  const bookmark=archived?.bookmark;
  const was=!!archived;archived=null;archivePending=0;archiveTurn++;
  if(was){proof=null;reader.annotation(null);annotations.clearArchiveChoice();await loadProof(bookmark);}
  renderState();maybeCompile();
 }
 el('historyReturn').onclick=guarded(returnLatest);
 function renderRevisionArchive(host,current){
  if(!selected||path!==selected.project.main||current.revisionsHidden)return;
  const id=getCurrent(),label=path,latest=selected.proofs.find(v=>v.path===path);
  if(!latest)return;
  const session=id+':'+label+':'+latest.id;
  const key=current.annotationRevision?.batch||current.proofRevision?.id||'legacy:'+current.rev;
  const box=mk('section',undefined,'revision-history');
  if(archived)host.append(action(tr('Back to latest proof'),guarded(returnLatest),'latest-proof'));
  host.append(box);
  let saved=archivePages.get(session);
  if(!saved){
   if(archivePages.size>12)archivePages.clear();
   saved={entries:[],next:undefined,loading:null};archivePages.set(session,saved);
  }
  const matching=()=>box.isConnected&&getCurrent()===id&&path===label&&path===selected?.project?.main;
  function paint(){
   if(!matching())return;
   box.replaceChildren();const rows=saved.entries.filter(x=>x.key!==key);
   if(rows.length){
    box.append(mk('strong',tr('Other revisions'),'revision-history-title'));
    for(const item of rows){
     const b=action('',guarded(()=>showArchive(item)),'revision-history-entry');
     b.dataset.revision=item.key;
     const brief=[item.notes?counted(item.notes,' notes'):'',item.text?counted(item.text,' text edits'):'',item.files?counted(item.files,' attachments'):''].filter(Boolean).join(' ');
     b.append(mk('span',day(item.updated)),mk('small',brief));box.append(b);
    }
   }
   if(saved.next!==undefined&&saved.next!==null)box.append(action(tr('Older revisions'),guarded(()=>more()),'more-revisions'));
  }
  async function more(){
   if(saved.loading||saved.next===null)return;
   const query=saved.next===undefined?'':'?'+new URLSearchParams({before:saved.next});
   saved.loading=json(href(id,'/revisions')+query);
   try{
    const found=await saved.loading;
    if(found.path!==label)return;
    const had=new Set(saved.entries.map(r=>r.key));
    for(const r of found.entries)if(!had.has(r.key)){saved.entries.push(r);had.add(r.key)}
    saved.next=found.next;paint();
   }finally{saved.loading=null;}
  }
  paint();
  if(saved.next===undefined){
   if(saved.loading)saved.loading.then(()=>queueMicrotask(paint)).catch(()=>{});
   else more().catch(()=>{if(matching())box.append(mk('p',tr('Revision history is unavailable.'),'files-label'))});
  }
 }
 function renderFiles(host){
  host.replaceChildren();
  if(!selected){host.append(mk('p',tr('Opening project files…'),'files-label'));return}
  const {project,files}=selected, buttons=mk('div',undefined,'file-buttons');
  buttons.append(action(tr('Upload files'),()=>el('uploadFiles').click()),action(tr('Upload folder'),()=>el('uploadDirectory').click()));
  host.append(buttons,mk('p',counted(files.length,' files, ')+bytes(files.reduce((n,f)=>n+Number(f.bytes),0)),'files-label'));
  if(!files.length){host.append(mk('p',tr('Upload a project folder to keep its directory structure.'),'files-label'));return}
  const root={dirs:new Map(),files:[]};
  for(const f of files){
   const parts=f.path.split('/');let branch=root;
   for(const name of parts.slice(0,-1)){
    if(!branch.dirs.has(name))branch.dirs.set(name,{dirs:new Map(),files:[]});
    branch=branch.dirs.get(name);
   }
   branch.files.push(f);
  }
  let expanded=expandedFileFolders.get(project.id);
  if(!expanded){expanded=new Set();expandedFileFolders.set(project.id,expanded)}
  const sort=(a,b)=>a.localeCompare(b,undefined,{numeric:true});
  const folder=(branch,prefix,host)=>{
   for(const name of [...branch.dirs.keys()].sort(sort)){
    const key=prefix+name, details=mk('details',undefined,'file-folder'), summary=mk('summary');
    details.dataset.folder=key;details.open=expanded.has(key);
    summary.append(icon('next'),mk('span',name));summary.title=key;
    details.addEventListener('toggle',()=>{if(details.isConnected){if(details.open)expanded.add(key);else expanded.delete(key)}});
    summary.addEventListener('click',()=>{if(details.open)expanded.delete(key);else expanded.add(key)});
    const children=mk('div',undefined,'file-children');folder(branch.dirs.get(name),key+'/',children);
    details.append(summary,children);host.append(details);
   }
   for(const f of [...branch.files].sort((a,b)=>sort(a.path,b.path))){
    const name=f.path.split('/').at(-1), canEdit=/\.(?:tex|bib|cls|sty|bst|txt|csv|md|cfg|def|bbx|cbx|bbl)$/i.test(f.path);
    const row=mk('div',undefined,'file-row'), file=action('',()=>canEdit?openEditor(f):downloadFile(project.id,f.path),'file-title');
    const dot=name.lastIndexOf('.'), extension=dot>0&&dot<name.length-1?name.slice(dot+1):'';
    if(extension){
     const tag=mk('span',extension.toUpperCase(),'file-extension');tag.setAttribute('aria-hidden','true');file.append(tag);
    }
    file.append(mk('span',extension?name.slice(0,dot):name,'file-base'));
    row.dataset.path=f.path;
    const dl=mk('a',undefined,'download-file');dl.href=fileHref(project.id,f.path);dl.download=name;dl.title=tr('Download ')+f.path;dl.setAttribute('aria-label',dl.title);dl.append(icon('pdfdownload'));
    const picker=mk('input');picker.type='file';picker.hidden=true;
    picker.onchange=guarded(async()=>{
     const src=picker.files[0];picker.value='';
     if(!src||getCurrent()!==project.id||!window.confirm(tr('Replace “')+f.path+tr('” with “')+src.name+tr('”? The path and existing proofs will be preserved.')))return;
     await api(fileHref(project.id,f.path),{method:'PUT',body:src,headers:{'If-Match':f.etag,'Content-Type':'application/octet-stream'}});
     await refresh({doCompile:true});panel();reader.toast(tr('Replaced ')+f.path);
    });
    const replace=action('',()=>picker.click(),'replace-file');replace.append(icon('replaceFile'));
    replace.title=tr('Replace ')+f.path;replace.setAttribute('aria-label',replace.title);
    const erase=action('',()=>{fileConfirm={id:project.id,f};el('confirmText').textContent=tr('Delete “')+f.path+tr('”? Existing proofs will be preserved.');el('confirmFile').showModal()},'deletable');
    erase.append(icon('x'));erase.title=f.path===project.main?tr('You cannot delete the main file'):tr('Delete ')+f.path;erase.setAttribute('aria-label',erase.title);erase.disabled=f.path===project.main;
    if(f.path===project.main)row.dataset.main='true';
    file.title=f.path+(f.path===project.main?tr(' (main file)'):'');file.setAttribute('aria-label',file.title);
    row.append(file,picker,dl,replace,erase);host.append(row);
   }
  };
  const tree=mk('div',undefined,'file-tree');folder(root,'',tree);host.append(tree);
 }
 function downloadFile(id,p){const a=mk('a');a.href=fileHref(id,p);a.download=p.split('/').at(-1);a.click()}
 el('uploadFiles').onchange=guarded(e=>upload(e.target,false));el('uploadDirectory').onchange=guarded(e=>upload(e.target,true));
 el('cancelFile').onclick=()=>{fileConfirm=null;el('confirmFile').close()};
 el('emptyFiles').onclick=()=>{reader.openRail();reader.switchTab('files')};
 el('newProject').onclick=showProjectForm;
 el('closeProjectForm').onclick=()=>el('projectDialog').close();
 el('compile').onclick=guarded(requestCompile);
 el('forceCompile').onclick=guarded(forceRecompile);
 // The switcher must paint before any network round trip.
 let menuRequest=null, listEpoch=0;
 function warmProjects(){
  if(menuRequest)return menuRequest;
  const epoch=listEpoch;
  menuRequest=json('/api/projects').then(data=>{
   if(epoch===listEpoch) projects=data.projects;
  }).finally(()=>{menuRequest=null});
  return menuRequest;
 }
 function drawProjects(){
  const menu=el('projectMenu'), current=selected?.project;
  const list=projects.map(p=>p.id===current?.id?current:p);
  if(current&&!list.some(p=>p.id===current.id))list.unshift(current);
  const key=JSON.stringify([current?.id,list.map(p=>[p.id,p.title])]);
  if(menu.dataset.items===key)return;
  const focused=menu.contains(document.activeElement)?document.activeElement.dataset.project:null;
  menu.dataset.items=key;
  const all=action(tr('All projects'),guarded(()=>portal()));
  all.dataset.project='';
  menu.replaceChildren(all);
  for(const p of list){
   const b=action(p.title,guarded(()=>enter(p.id)));
   b.dataset.project=p.id;
   b.setAttribute('aria-current',p.id===getCurrent()?'true':'false');
   menu.append(b);
  }
  if(focused!=null)(Array.from(menu.children).find(b=>b.dataset.project===focused)||all).focus({preventScroll:true});
 }
 el('projectSwitch').onclick=()=>{
  if(screen==='portal'){el('projectRows').scrollIntoView({block:'nearest'});return}
  const menu=el('projectMenu'), toggle=el('projectSwitch');
  if(!menu.hidden){menu.hidden=true;toggle.setAttribute('aria-expanded','false');return}
  drawProjects();
  menu.hidden=false;toggle.setAttribute('aria-expanded','true');
  const turn=generation;
  warmProjects().then(()=>{
   if(!menu.hidden&&turn===generation&&screen==='reader')drawProjects();
  }).catch(()=>{if(!menu.hidden&&turn===generation)notify(new Error(tr('Could not refresh projects. Try again shortly.')))});
 };
 el('projectMenu').addEventListener('click',e=>{
  if(e.target.closest('button')){
   el('projectMenu').hidden=true;el('projectSwitch').setAttribute('aria-expanded','false');
  }
 });
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('#projectMenu,#projectSwitch')){el('projectMenu').hidden=true;el('projectSwitch').setAttribute('aria-expanded','false')}});
 addEventListener('popstate',guarded(()=>{const id=new URLSearchParams(location.search).get('project');return id?enter(id,{pop:true}):portal({pop:true})}));
 async function begin(){
  el('newProject').disabled=true;
  try{
   const id=new URLSearchParams(location.search).get('project');
   if(id)await enter(id,{pop:true,started:0});else{session=await json('/api/session');await portal({pop:true});}
  }catch(e){
   if(e.status===401||e.status===403){
    note(tr('Sign in with the owner’s account.'));
    const a=mk('a',tr('Sign in with ChatGPT'),'solid');a.href='/signin-with-chatgpt?return_to='+encodeURIComponent(location.pathname+location.search);a.target='_top';el('portalNotice').append(a);
   }else if(screen==='reader')reader.toast(e.message);else note(e.message,true);
  }
 }
 document.addEventListener('ownrefine-language',()=>{
  delete el('projectMenu').dataset.items;
  if(screen==='portal'){
   document.title='OwnRefine';
   if(portalData)renderPortal(portalData);
  }else renderState();
 });
 begin();
 setInterval(()=>{if(!document.hidden&&screen==='reader'&&selected&&!editingFile&&!openingTurn)refresh({doCompile:true}).catch(()=>{})},2300);
 return {renderFiles,renderSettings,renderRevisionArchive,batchNotes:annotations.batchNotes,focusNote:annotations.focusNote,renderAnnotations:annotations.render,addAnnotation:annotations.receive};
}
