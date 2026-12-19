import {annotationLocation} from './revision-navigation.mjs';
import {counted,tr,locale,english,localError} from './i18n.mjs';
const by=id=>document.getElementById(id);
const create=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
const button=(name,fn,cls)=>{const b=create('button',cls,name);b.type='button';b.addEventListener('click',fn);return b};
const pageLabel=n=>tr('Page ')+n.first+(n.first===n.last?'':'–'+n.last)+tr('pageSuffix');
const stateName={draft:'Ready for handoff',reviewing:'In review',staged:'Pending compilation',failed:'Compilation failed',applied:'Completed'};
const when=t=>new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(t);
export function createAnnotations({reader,json,send,href,files,onStaged,onArchive,onReturn,inArchive}){
 let project=null,path=null,active=null,selection=null,chosen='',chosenArchive=false,stateKey='',historyKey='',noteSaving=false,retiring=false,delTarget='',run=0,chooseRun=0;
 const emptyArchive=()=>({batches:[],next:undefined,loading:false,error:''});
 let archive=emptyArchive();
 const expandedHistory=new Set();
 const route=(id=project,sub='')=>href(id,'/annotations'+sub);
 const batchRoute=(act='',b=active)=>route(project,'/'+b.id+(act?'/'+act:''));
 const message=e=>String(e?.message||e);
 const report=e=>reader.toast(message(e));
 const attempt=fn=>(...a)=>Promise.resolve().then(()=>fn(...a)).catch(report);
 function refreshBadge(){
  by('annotationBadge').textContent=active?.count||0;
  by('annotationBadge').dataset.positive=String(!!active?.count);
 }
 function notifyChanges(){
  refreshBadge();
  if(reader.currentTab()==='annotations')render(reader.sidebar);
 }
 async function refresh(){
  if(!project||!path)return;
  const p=project, f=path, n=++run;
  try{
   const d=await json(route(p)+'?'+new URLSearchParams({path:f}));
   if(project!==p||path!==f||n!==run)return;
   const saved=d.history.map(b=>b.id+':'+b.stamp).join(',');
   const tag=(d.active?.id||'')+':'+(d.active?.stamp||'')+':'+saved;
   if(tag===stateKey)return;
   active=d.active;stateKey=tag;
   if(saved!==historyKey){historyKey=saved;archive=emptyArchive()}
   if(chosen&&!chosenArchive&&!active?.notes.some(n=>n.id===chosen)){chosen='';reader.annotation(null)}
   notifyChanges();if(by('handoffDialog').open)showDetails();
  }catch(e){
   if(project!==p||path!==f||n!==run)return;
   if(reader.currentTab()==='annotations')reader.sidebar.replaceChildren(create('p','annot-info',tr('Unable to load notes: ')+message(e)));
  }
 }
 function selectDocument(id,next){
  if(project===id&&path===next)return;
  run++;chooseRun++;project=id;path=next;active=null;chosen='';chosenArchive=false;stateKey='';historyKey='';selection=null;delTarget='';retiring=false;
  reader.annotation(null);expandedHistory.clear();archive=emptyArchive();
  for(const id of ['annotationDialog','handoffDialog'])if(by(id).open)by(id).close();
  notifyChanges();
 }
 function receive(s){
  if(!project||!path||!s?.proof)return;
  if(active&&active.status!=='draft'){reader.toast(tr('Your assistant is working on this batch. Add notes once it is complete or returned.'));return}
  if(s.quote.length>4000||s.last-s.first>5||!s.rects.length||s.rects.length>120){reader.toast(tr('Selection too long. Add separate notes for shorter passages.'));return;}
  selection={id:project,path,...s,noteId:crypto.randomUUID()};
  by('annotationDialogTitle').textContent=tr('Add note');by('annotationSelection').textContent=pageLabel(s)+(tr('colonSeparator'))+s.quote;
  by('saveAnnotation').textContent=tr('Save note');by('annotationText').value='';by('annotationHint').textContent=tr('Saving a note leaves the manuscript unchanged and does not start work.');
  by('annotationDialog').showModal();by('annotationText').focus({preventScroll:true});
 }
 function edit(n,batch){
  const returnToDraft=batch.status!=='draft'&&batch.status!=='applied';
  selection={id:project,path,n,stamp:batch.stamp,batch:batch.id,returnToDraft};
  by('annotationDialogTitle').textContent=tr('Edit note');by('annotationSelection').textContent=pageLabel(n)+(tr('colonSeparator'))+n.quote;
  by('saveAnnotation').textContent=returnToDraft?tr('Return and save'):tr('Save note');
  by('annotationText').value=n.text;
  by('annotationHint').textContent=returnToDraft?tr('Saving returns this batch to draft and invalidates the assistant’s previous version.'):batch.status==='applied'?tr('Only this note will change. Applied revisions and your paper stay the same.'):tr('Only this note will change. Your paper stays the same.');
  by('annotationDialog').showModal();by('annotationText').focus({preventScroll:true});
 }
 by('cancelAnnotation').onclick=()=>by('annotationDialog').close();
 by('annotationForm').addEventListener('submit',e=>{
  e.preventDefault();if(noteSaving||!selection)return;
  const s=selection,text=by('annotationText').value.trim();
  if(!text){by('annotationHint').textContent=tr('Enter a note.');return}
  noteSaving=true;by('saveAnnotation').disabled=true;
  (async()=>{
   try{
    let modified;
    if(s.n)modified=await send(route(s.id,'/'+s.batch+'/note/'+s.n.id),'PATCH',{stamp:s.stamp,text,returnToDraft:s.returnToDraft});
    else await send(route(s.id),'POST',{path:s.path,proof:s.proof,quote:s.quote,first:s.first,last:s.last,rects:s.rects,noteId:s.noteId,note:text});
    if(s.id===project&&s.path===path){
     const r=getSelection();if(!r.isCollapsed)r.removeAllRanges();
     if(modified?.batch?.status==='applied'){
      archive=emptyArchive();
      if(chosenArchive&&chosen===s.n.id){
       const note=modified.batch.notes.find(n=>n.id===chosen);
       if(note)await onArchive(note,modified.batch).catch(report);
      }
     }
     await refresh();
     reader.openRail();if(reader.currentTab()!=='annotations')reader.switchTab('annotations');
     else if(modified?.batch?.status==='applied')render(reader.sidebar);
     reader.toast(s.n?(s.returnToDraft&&text!==s.n.text?tr('Note updated. Batch returned to draft.'):tr('Note updated.')):tr('Note saved. Tell your assistant when the batch is ready.'));
    }
    by('annotationDialog').close();
   }catch(e){by('annotationHint').textContent=message(e)}
   finally{noteSaving=false;by('saveAnnotation').disabled=false}
  })()
 });
 function clearArchiveChoice(){
  if(!chosenArchive)return;
  chosen='';chosenArchive=false;chooseRun++;
  if(reader.currentTab()==='annotations')render(reader.sidebar);
 }
 async function choose(n,b){
  const turn=++chooseRun,p=project,f=path;
  if(b.status==='applied'){
   if(chosenArchive&&chosen===n.id){await onReturn();return;}
   if(!await onArchive(n,b)||turn!==chooseRun||p!==project||f!==path)return;
   chosenArchive=true;chosen=n.id;
   if(reader.currentTab()==='annotations')render(reader.sidebar);
   return;
  }
  if(chosenArchive||inArchive())await onReturn();
  if(p!==project||f!==path)return;
  chosen=chosen===n.id?'':n.id;
  if(!reader.annotation(chosen?n:null,!!chosen)&&chosen)reader.toast(tr('This selection is from an earlier proof. Refer to the quoted text.'));
  if(reader.currentTab()==='annotations')render(reader.sidebar);
 }
 function render(host){
  host.replaceChildren();
  const caption=create('div','annot-caption'), title=create('strong','',tr('Current notes'));
  caption.append(title);if(active)caption.append(create('span','annot-status',tr(stateName[active.status])||''));
  host.append(caption);
  if(!active){
   host.append(create('p','annot-info',tr('Select text in the paper and choose “Add note”. You can mark several passages.')));
  }else{
   host.append(create('p','annot-info',active.status==='draft'?tr('Tell your assistant when ready. This batch will create one revision.'):active.status==='staged'?tr('Preparing a new proof. All changes will be published together when compilation succeeds.'):active.status==='failed'?tr('No changes were applied. The notes and original are intact.'):tr('Batch handed off. The manuscript is unchanged.')));
   if(active.error)host.append(create('p','annot-error',localError(active.error)));
   for(const n of active.notes)host.append(noteCard(n,active));
   const tools=create('div','annot-actions');
   tools.append(button(tr('Handoff details'),()=>{showDetails(true);by('handoffDialog').showModal()}));
   if(active.status==='failed')tools.append(button(tr('Retry compilation'),attempt(async()=>{await send(batchRoute('retry'),'POST',{stamp:active.stamp});await refresh();onStaged()})));
   if(active.status!=='draft'){
    const ret=button(retiring?tr('Confirm return'):tr('Return to draft'),attempt(async()=>{
      if(!retiring){retiring=true;render(host);return}
      await send(batchRoute('return'),'POST',{stamp:active.stamp});retiring=false;await refresh();reader.toast(tr('Returned to draft. Notes preserved.'));
    }));
    tools.append(ret);
    if(retiring)tools.append(button(tr('Cancel'),()=>{retiring=false;render(host)}));
   }
   host.append(tools);
  }
  const log=create('section','annot-history');log.append(create('strong','',tr('Archived notes')));
  if(archive.error){log.append(create('p','annot-info',tr('Archive unavailable.')),button(tr('Retry'),()=>{archive.error='';moreArchive();},'more-annotations'))}
  else if(!archive.batches.length)log.append(create('p','annot-info',archive.next===null?tr('No completed notes yet.'):tr('Loading completed notes…')));
  for(const a of archive.batches){
   const remaining=a.notes.length===a.count?'':tr(', retained ')+a.notes.length+tr('itemSuffix');
   const group=create('details','annot-archive'), head=create('summary','',when(a.appliedAt??a.updated)+' '+counted(a.count,' notes, 1 revision')+remaining);
   group.dataset.batch=a.id;group.open=expandedHistory.has(a.id);
   const content=create('div','annot-archive-content');
   for(const n of a.notes)content.append(noteCard(n,a));
   group.append(head,content);log.append(group);
   const remember=open=>{if(open)expandedHistory.add(a.id);else expandedHistory.delete(a.id);};
   head.addEventListener('click',()=>remember(!group.open));
   group.addEventListener('toggle',()=>{if(group.isConnected)remember(group.open)});
  }
  if(!archive.error&&archive.next)log.append(button(archive.loading?tr('Loading…'):tr('Older notes'),()=>moreArchive(),'more-annotations'));
  host.append(log);
  if(!archive.error&&archive.next===undefined&&!archive.loading)moreArchive();
 }
 function noteCard(n,b){
  const row=create('article','annot-card'+(b.status==='applied'?' saved-note':'')), view=button('',attempt(()=>choose(n,b)),'annot-main');row.dataset.note=n.id;
  view.append(create('span','annot-meta',pageLabel(n)),create('span','annot-quote',n.quote),create('span','annot-text',n.text));
  view.setAttribute('aria-pressed',String(chosen===n.id));
  if(chosen===n.id)row.classList.add('selected');
  const acts=create('div','annot-card-actions'), returning=b.status!=='draft'&&b.status!=='applied';
  acts.append(button(tr('Edit'),()=>edit(n,b)),button(delTarget===n.id?(returning?tr('Return and delete'):tr('Confirm deletion')):tr('Delete'),attempt(async()=>{
    if(delTarget!==n.id){delTarget=n.id;render(reader.sidebar);return}
    const id=project, currentPath=path;
    await send(batchRoute('note/'+n.id,b),'DELETE',{stamp:b.stamp,returnToDraft:returning});
    if(project!==id||path!==currentPath)return;
    delTarget='';
    if(b.status==='applied')archive=emptyArchive();
    if(chosen===n.id){if(chosenArchive)await onReturn();else{chosen='';reader.annotation(null)}}
    await refresh();if(b.status==='applied'&&reader.currentTab()==='annotations')render(reader.sidebar);
    reader.toast(returning?tr('Note deleted. The previous batch cannot be submitted.'):tr('Note deleted.'));
  })));
  if(delTarget===n.id){
   acts.append(button(tr('Cancel'),()=>{delTarget='';render(reader.sidebar)}));
   const warning=returning?tr('This returns the batch to draft and invalidates the assistant’s previous version.'):b.status==='applied'?tr('Deleting a note keeps the applied revision.'):'';
   if(warning)row.append(create('p','annot-note-warning',warning));
  }
  row.prepend(view);row.append(acts);return row;
 }
 // Focusing a card must never toggle off its original PDF selection.
 async function batchNotes(batchId,valid){
  const a=archive;
  let batch=a.batches.find(b=>b.id===batchId);
  while(project&&path&&!batch&&a===archive&&a.next!==null&&!a.error&&valid()){
   await moreArchive();
   batch=a.batches.find(b=>b.id===batchId);
  }
  if(a!==archive||!valid())return;
  return batch;
 }
 async function focusNote(batchId,noteId,location,valid){
  const batch=await batchNotes(batchId,valid);
  if(!valid())return;
  const matches=batch?.notes.filter(n=>noteId?n.id===noteId:annotationLocation(n,[location]))??[];
  if(matches.length!==1)return false;
  const note=matches[0];
  expandedHistory.add(batch.id);
  if(!noteId){
   try{if(!await onArchive(note,batch))return;}catch(e){report(e);return;}
  }
  chosen=note.id;chosenArchive=true;
  reader.openRail();reader.switchTab('annotations');
  const card=reader.sidebar.querySelector('.annot-card.selected');
  card?.scrollIntoView({block:'nearest'});
  return true;
 }
 function moreArchive(){
  const a=archive;
  if(!a.pending)a.pending=loadArchive().finally(()=>{a.pending=null});
  return a.pending;
 }
 async function loadArchive(){
  const p=project,f=path,a=archive;
  if(!p||!f||a.loading||a.next===null)return;
  a.loading=true;
  try{
   const d=await json(route(p,'/archive')+'?'+new URLSearchParams({path:f,...a.next?{before:a.next}:{}}));
   if(archive!==a||p!==project||f!==path)return;
   const seen=new Set(a.batches.map(b=>b.id));
   a.batches.push(...d.batches.filter(b=>!seen.has(b.id)));a.next=d.next;
  }catch(e){if(archive===a)a.error=message(e)}
  finally{a.loading=false;if(archive===a&&reader.currentTab()==='annotations')render(reader.sidebar);}
 }
 function showDetails(reset=false){
  const b=active;
  if(!b){if(by('handoffDialog').open)by('handoffDialog').close();return;}
  const pack={project_id:project,batch_id:b.id,path:b.path,stamp:b.stamp,status:b.status,baseProof:b.baseProof,baseVersion:b.baseVersion,
   comments:b.notes.map(({id,first,last,quote,text})=>({id,pages:pageLabel({first,last}),quote,instruction:text}))};
  by('handoffDetails').textContent=JSON.stringify(pack,null,2);
  by('claimAnnotations').hidden=b.status!=='draft';
  for(const k of ['handoffRead','handoffSubmit'])by(k).hidden=b.status==='draft';
  if(reset||!by('handoffFile').options.length){
   by('handoffFile').replaceChildren(...files().filter(f=>/\.(?:tex|bib|sty|cls|bst|bbl|cfg|def|bbx|cbx|txt|csv|md)$/i.test(f.path))
    .sort((a,z)=>a.path===path?-1:z.path===path?1:a.path.localeCompare(z.path)).map(f=>new Option(f.path,f.path)));
   for(const k of ['handoffSource','handoffPatch','handoffStatus','handoffPosition']){const n=by(k);if(n.matches('textarea'))n.value='';else n.textContent='';}
   by('handoffLine').value='1';
  }
 }
 by('closeHandoff').onclick=()=>by('handoffDialog').close();
 const doHandoff=(id,fn)=>{by(id).onclick=async()=>{const b=by(id);if(b.disabled)return;b.disabled=true;by('handoffStatus').textContent='';
  try{await fn();}catch(e){by('handoffStatus').textContent=message(e);}finally{b.disabled=false}}};
 doHandoff('claimAnnotations',async()=>{
  await send(batchRoute('claim'),'POST',{stamp:active.stamp});await refresh();
  by('handoffStatus').textContent=tr('Claimed. The manuscript is unchanged.');
 });
 doHandoff('handoffLoad',async()=>{
  const q=new URLSearchParams({path:by('handoffFile').value,line:by('handoffLine').value,limit:'120'});
  const out=await json(batchRoute('source')+'?'+q);
  by('handoffSource').value=out.text;
  by('handoffPosition').textContent=out.path+(english()?', lines ':tr(', p. '))+out.firstLine+'–'+out.lastLine+tr(' / ')+out.totalLines+tr(' lines');
 });
 doHandoff('handoffApply',async()=>{
  const raw=by('handoffPatch').value;
  let parsed;try{parsed=JSON.parse(raw);}catch{throw Error(tr('Enter a valid JSON patch.'))}
  await send(batchRoute('stage'),'POST',{stamp:active.stamp,replacements:Array.isArray(parsed)?parsed:parsed.replacements});
  by('handoffDialog').close();await refresh();onStaged();
 });
 return {batchNotes,focusNote,selectDocument,receive,render,refresh,clearArchiveChoice,current:()=>active};
}
