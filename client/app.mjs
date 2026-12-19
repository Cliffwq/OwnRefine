import './pickers.mjs';
import {counted,tr,locale,english,localError,formatName,compileTiming} from './i18n.mjs';
import {decodeEnvelope} from './bytes.mjs';
import {classifyOutline,closestPreceding} from './outline-navigation.mjs';
import {installRailResize} from './rail-resize.mjs';
import {pdfLinkHotspots,resolvePdfDestination} from './pdf-links.mjs';
import {createSharpViewport} from './sharp-viewport.mjs';
import {startOnlineProof} from './cloud.mjs';
import {distributeOldText} from './revision-labels.mjs';
import {annotationLocation,createRevisionCursor,indexRevision,revisionScrollLeft} from './revision-navigation.mjs';
import * as PDF from './vendor/pdf.min.mjs';
PDF.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
const get=id=>document.getElementById(id);
const stage=get('stage'), stack=get('paperStack'), sidebar=get('sideContent'), desktop=matchMedia('(min-width:871px)');
const make=(name,klass,content)=>{const n=document.createElement(name);if(klass)n.className=klass;if(content!==undefined)n.textContent=content;return n};
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
let data=null, state=null, doc=null, activePage=1, curEdit=-1, tab='outline', pages=[], zoom='fit', scale=1, rail=desktop.matches, route='', generation=0, renders=0, poll=false, hidden=false, tToast, jump=0, userScroll=0, lastError='';
const revisionCursor=createRevisionCursor(paintRevisionCursor,revealRevisionLocation);
const sharp=createSharpViewport(stage,()=>pages);
installRailResize(get('railResize'),get('workspace'));
const show=n=>n.hidden=false, hide=n=>n.hidden=true;
function toast(t){clearTimeout(tToast);get('toast').textContent=t;show(get('toast'));tToast=setTimeout(()=>hide(get('toast')),2100)}
let layoutKey='', activeAnnotation=null, displayedPdf=null, openingPerf=null, lastForceCheck=null;
let labelsByEdit=new WeakMap();
const oldWidth=(()=>{let ctx;return s=>{if(!ctx){ctx=document.createElement('canvas').getContext('2d');ctx.font='100px '+getComputedStyle(document.body).fontFamily;}return ctx.measureText(s).width/100;};})();
let readerPdfWorker=null;
function warmPdfWorker(){
 if(!readerPdfWorker||readerPdfWorker.destroyed){
  try{
   const next=PDF.PDFWorker.create();readerPdfWorker=next;
   next.promise.catch(()=>{if(readerPdfWorker===next)readerPdfWorker=null;});
  }catch{/* PDF.js may still start its default worker when it opens the PDF. */}
 }
 return readerPdfWorker;
}
function sizeFor(page){
  const w=page.w,h=page.h,small=stage.clientWidth<=745;
  if(zoom==='fit')return stage.clientWidth/w;
  const padded=Math.max(.05,(stage.clientWidth-(small?16:72))/w);
  if(zoom==='page')return Math.min(padded,Math.max(.05,(stage.clientHeight-(small?22:41))/h));
  return Number(zoom)*96/72;
}
function setRail(value){
  rail=value;document.body.classList.toggle('collapsed',!rail);
  if(value&&!desktop.matches&&touchRange){clearTouch();hide(get('quoteTools'))}
  get('railToggle').setAttribute('aria-expanded',String(rail));get('veil').hidden=!rail||desktop.matches;
}
function go(pg, y=0, rel=.09, closeRail=true){
  if(!pages.length)return;
  pg=clamp(Math.round(Number(pg)||1),1,pages.length);
  if(!desktop.matches&&closeRail)setRail(false);
  const target=pages[pg-1];activePage=pg;
  stage.scrollTop=Math.max(0,target.el.offsetTop+(target.scale||scale)*y-(y?rel*stage.clientHeight:Math.min(21,stage.clientHeight*.04)));
  position(); schedule();
}
// Number groups in order of first appearance. Keep interleaved rows in PDF order.
function colorNoteGroups(details,locations,notes=[]){
  const groups=new Map();
  const rows=details.querySelectorAll('.change-detail-row');
  locations.forEach((location,i)=>{
    const row=rows[i],button=row.querySelector('.change-detail-note');
    if(!button)return;
    let id=location.item.noteId;
    if(!Object.hasOwn(location.item,'noteId')){
      const matches=notes.filter(note=>annotationLocation(note,[location]));
      if(matches.length===1)id=matches[0].id;
    }
    if(!id)return;
    if(!groups.has(id))groups.set(id,groups.size+1);
    const group=groups.get(id);
    // Muted sage, dusty rose, blue, ochre, lilac and teal, then shifted hues.
    const hues=[144,354,209,38,275,178,14,73,322,239];
    const hue=(hues[(group-1)%10]+Math.floor((group-1)/10)*12)%360;
    row.dataset.noteGroup=group;
    const lightness=[58,48,66][Math.floor((group-1)/10)%3];
    row.style.setProperty('--note-color','hsl('+hue+' 24% '+lightness+'%)');
    button.textContent=tr('Related note')+' '+group;
  });
}
function switchTab(t){
  tab=t;
  for (const id of ['outline','diff','figures','files','annotations','settings'])get('tab-'+id).setAttribute('aria-pressed',String(t===id));
  sidebar.replaceChildren(); if(t==='files'){online.renderFiles(sidebar);return} if(t==='settings'){online.renderSettings(sidebar);return} if(t==='annotations'){online.renderAnnotations(sidebar);return} if(!data)return;
  const row=(dest,cls,label,page,top=0,ord='')=>{
    const b=make('button',cls);
    if(ord)b.append(make('span','ordinal',ord));
    b.append(make('span','',label),make('span','pg',page));b.dataset.page=page;b.dataset.y=top;
    b.onclick=()=>go(page,top); dest.append(b);return b;
  };
  if(t==='outline'){
    let group=sidebar,idx=0;
    const {sections,links}=classifyOutline(data.toc,data.pages);
    for(const [level,title,p,y] of sections){
      if(level===1){group=make('div','major');sidebar.append(group);idx++}
      const button=row(group,level===1?'chapter':level===2?'child':'part',title,p,y,level===1?String(idx).padStart(2,'0'):'');
      button.dataset.depth=level;
      button.onclick=()=>go(p,y,Math.min(stage.clientHeight*.22,150)/Math.max(1,stage.clientHeight));
    }
    if(links.length){
      const more=make('details','extra-bookmarks');more.append(make('summary','',tr('Other PDF bookmarks')));
      for(const [,title,p,y] of links){const b=row(more,'child',title,p,y);b.dataset.returnBookmark='true'}
      sidebar.append(more);
    }
    if(!sections.length&&!links.length)sidebar.append(make('div','note',tr('This PDF has no outline.')));
  }else if(t==='figures'){
    for(const [id,p,y] of data.figures){
      const b=row(sidebar,'fig','Figure '+id,p,y);
      b.prepend(make('span','thumb',String(id).padStart(2,'0')));
    }
    if(!data.figures.length)sidebar.append(make('div','note',tr('No figures could be located.')));
  }else{
    const intro=make('div','note');
    if(data.annotationHistoryView)intro.textContent=tr('Viewing the original annotated proof.');
    else if(data.revisionsHidden)intro.textContent=tr('Only revisions to the main file are shown.');
    else if(data.textDiffPending)intro.textContent=tr('Checking text changes…');
    else if(data.textDiffFallback)intro.textContent=tr('No matching baseline PDF. Showing the original marks for this version.');
    else if(data.annotationRevision)intro.textContent=tr('The completed notes were combined into one revision.');
    else if(data.proofRevision)intro.textContent=tr('Text and attachment changes from this build form one revision.');
    else if(!data.prev&&!data.diff.length)intro.append(make('strong','',tr('First proof')),document.createTextNode(tr('Changes will appear here after your next save. New text is green, with the original in red above it.')));
    else if(!data.diff.length)intro.append(make('strong','',tr('No text changes detected')),document.createTextNode(tr('See the compiled PDF for figures and layout.')));
    else intro.textContent=tr('Changes from the previous version are listed here.');
    sidebar.append(intro);
    data.diff.forEach((edit,i)=>{
      const b=make('button','change');b.dataset.edit=i;b.setAttribute('aria-pressed',String(curEdit===i));
      const heading=make('div','type');
      const batch=data.annotationRevision;
      heading.append(make('span','',batch?tr('Note revision'):tr('Current revision')));
      if(batch)heading.append(make('span','',counted(batch.count,' notes')));
      const f=edit.locations.filter(q=>q.kind==='format').length, attachments=edit.locations.filter(q=>q.kind==='asset');
      const n=edit.locations.length-f-attachments.length, a=attachments.length, unique=new Set(attachments.map(r=>r.path)).size;
      const detail=[n?counted(n,' text edits'):'',f?counted(f,' formatting changes'):'',a?counted(unique,' attachments, ')+counted(a,' references'):''].filter(Boolean).join('　');
      b.append(heading,make('span','batch-label',detail||(data.textDiffPending?tr('Checking…'):tr('No visible changes'))));
      if(a)b.append(make('span','batch-description',tr('Changed attachments have dashed green outlines.')));
      if(edit.locations.length)b.append(make('span','batch-description',tr('Select to show the revision. Select again to hide it.')));
      b.onclick=()=>selectChange(curEdit===i?-1:i);sidebar.append(b);
      if(edit.locations.length){
        const more=make('details','change-details');more.dataset.editDetails=i;
        more.append(make('summary','',a?tr('View locations and original text'):tr('Compare original and revised text')));
        for(const [k,location] of edit.locations.entries()){
          const row=make('div','change-detail-row');
          row.dataset.changeDetail=location.id;
          const jump=make('button','change-detail-jump',`${k+1}. ${tr(location.label)}${tr(', p. ')}${location.rect[0]}${tr('pageSuffix')}`);jump.type='button';
          jump.onclick=()=>{if(curEdit!==i)selectChange(i);revisionCursor.visit(location.id);};
          const head=make('div','change-detail-head');head.append(jump);row.append(head);
          if(batch?.batch&&location.item){
            const note=make('button','change-detail-note',tr('Related note'));note.type='button';
            note.onclick=async()=>{
              if(await online.focusNote(batch.batch,null,location,()=>row.isConnected)===false)
                toast(tr('No unique note found for this change.'));
            };
            head.append(note);
          }
          const span=location.item;
          if(!span)row.append(make('p','change-asset',location.path));
          else if(span.kind==='format')row.append(make('p','change-after',span.format?formatName(span.format)+(tr('colonSeparator'))+span.new:span.new));
          else{if(span.old)row.append(make('p','change-before',span.old));if(span.new)row.append(make('p','change-after',span.new));}
          if(span?.oldTruncated||span?.newTruncated)row.append(make('small','',tr('See the corresponding proof for the full text of this change.')));
          more.append(row);
        }
        sidebar.append(more);
        if(batch?.batch){
          const legacy=edit.locations.some(l=>l.item&&!Object.hasOwn(l.item,'noteId'));
          if(!legacy)colorNoteGroups(more,edit.locations);
          else more.addEventListener('toggle',async()=>{
            if(!more.open)return;
            const saved=await online.batchNotes(batch.batch,()=>more.isConnected);
            if(more.isConnected)colorNoteGroups(more,edit.locations,saved?.notes);
          });
        }
      }
    });
    online.renderRevisionArchive(sidebar,data);
  }
  sidebar.scrollTop=0;focusNav();paintRevisionDetail(revisionCursor.current());
}
function focusNav(){
  if(!data||tab==='files'||tab==='annotations'||tab==='settings')return;
  let current=null;
  if(tab==='diff'){
    current=sidebar.querySelector('[data-edit="'+curEdit+'"]');
    for(const b of sidebar.querySelectorAll('button.change'))b.setAttribute('aria-pressed',String(b===current));
  }
  else{
    const y=stage.scrollTop+Math.min(stage.clientHeight*.22,150);
    const rows=sidebar.querySelectorAll('button[data-page]:not([data-return-bookmark])');
    current=closestPreceding(rows,y,b=>{
      const pg=pages[Number(b.dataset.page)-1];
      return pg?pg.el.offsetTop+Number(b.dataset.y)*(pg.scale||scale):NaN;
    });
    if(!current&&activePage===1&&tab==='outline')current=rows[0]??null;
  }
  const old=sidebar.querySelector('.active');
  if(current!==old){
    old?.classList.remove('active');old?.removeAttribute('aria-current');
    if(current){current.classList.add('active');if(tab==='outline')current.setAttribute('aria-current','location');
      const rect=current.getBoundingClientRect(), sr=sidebar.getBoundingClientRect();
      if(rect.top<sr.top+5||rect.bottom>sr.bottom-5)sidebar.scrollTop+=rect.top-sr.top-sr.height*.20;
    }
  }
}
function position(){
  if(!pages.length)return;
  const y=stage.scrollTop+Math.min(150,stage.clientHeight*.22);
  let current=1;
  for (const p of pages)if(p.el.offsetTop<=y)current=p.num;
  activePage=current;scale=pages[current-1].scale||scale;
  if(document.activeElement!==get('number'))get('number').value=current;
  get('prevPage').disabled=current===1;get('nextPage').disabled=current===pages.length;focusNav();
}
function fitOld(t){
  if(!t)return;
  t.style.transform='translate(-50%, -50%)';
  const box=t.parentElement.getBoundingClientRect(), r=t.getBoundingClientRect();
  const target=Number(t.dataset.fontRatio)*t.closest('.mark').getBoundingClientRect().height/100;
  const k=Math.min(box.width*.966/Math.max(1,r.width),box.height*.98/Math.max(1,r.height),target||Infinity);
  t.style.transform='translate(-50%, -50%) scale('+k+')';
}
function selectChange(i,locationId=null){
  curEdit=Number.isInteger(i)&&i>=0&&i<(data?.diff.length||0)?i:-1;
  document.body.classList.toggle('clean',curEdit<0);get('mode').setAttribute('aria-checked',String(curEdit>=0));
  stack.querySelectorAll('.mark').forEach(b=>{
    const chosen=Number(b.dataset.edit)===curEdit;
    const wasHidden=b.hidden;b.classList.toggle('active',chosen);b.hidden=!chosen;
    if(chosen&&wasHidden)fitOld(b.querySelector('.oldText'));
  });
  revisionCursor.show(data?.diff[curEdit]?.locations??[],locationId);
  focusNav();
}
function paintRevisionDetail(location){
  if(tab!=='diff')return;
  for(const r of sidebar.querySelectorAll('[data-change-detail]')){
    const chosen=!!location&&r.dataset.changeDetail===location.id;
    r.classList.toggle('current-change',chosen);
    const button=r.querySelector('.change-detail-jump');
    if(chosen)button?.setAttribute('aria-current','location');else button?.removeAttribute('aria-current');
  }
}
function paintRevisionCursor(location,index,total){
  const which=get('whichChange'), label=location?tr('Change ')+(index+1)+' / '+total:counted(total,' changes');
  if(which.textContent!==label)which.textContent=label;
  which.title=location?tr(location.label)+tr(', p. ')+location.rect[0]+tr('. View this change.'):tr('Use the up and down arrows to move between changes.');
  get('locator').hidden=!total;get('prevChange').disabled=get('nextChange').disabled=!total;
  for(const b of stack.querySelectorAll('.mark.nav-current')){
    if(b.dataset.location!==location?.id)b.classList.remove('nav-current');
  }
  if(location){
    for(const b of stack.querySelectorAll(`.mark[data-location="${location.id}"]`))b.classList.add('nav-current');
  }
  paintRevisionDetail(location);
}
function revealRevisionLocation({rect:[n,x,y,w]}){
  const p=pages[n-1];if(!p)return;
  // Stay on the target page even when the change is just below its top edge.
  go(n,y,Math.min(.22,120/Math.max(1,stage.clientHeight)));
  const max=stage.scrollWidth-stage.clientWidth;
  if(max>1){
    const offset=p.el.getBoundingClientRect().left-stage.getBoundingClientRect().left+stage.scrollLeft-stage.clientLeft;
    stage.scrollLeft=revisionScrollLeft(stage.scrollLeft,stage.clientWidth,offset,p.scale||scale,x,w,max);
  }
}
function annotationMark(note,jump=false){
  activeAnnotation=note;
  stack.querySelectorAll('.annotation-layer').forEach(x=>x.remove());
  if(!note)return true;
  if(note.proof!==data?.rev)return false;
  const layers=new Map();
  for(const [n,x,y,w,h] of note.rects){
    const page=pages[n-1];if(!page)continue;
    let layer=layers.get(n);
    if(!layer){layer=make('div','annotation-layer'+(note.archived?' archived-annotation-layer':''));page.el.append(layer);layers.set(n,layer)}
    const r=make(note.archived?'button':'i','annotation-mark');
    if(note.archived){
      r.type='button';r.setAttribute('aria-label',tr('Original note'));
      r.onclick=()=>online.focusNote(note.batchId,note.id,null,()=>activeAnnotation===note);
    }else r.setAttribute('aria-hidden','true');
    Object.assign(r.style,{left:(x*100)+'%',top:(y*100)+'%',width:(w*100)+'%',height:(h*100)+'%'});
    layer.append(r);
  }
  const anchor=note.rects.find(r=>r[0]===note.first);
  if(note.archived&&anchor&&layers.has(note.first)){
    const [,x,y,,h]=anchor;
    const bubble=make('aside','archived-note-bubble');bubble.setAttribute('aria-label',tr('Original note'));
    const caption=make('strong','',tr('Original note'));bubble.append(caption,make('p','archived-note-text',note.text));
    bubble.style.setProperty('--anchor-x',(x*100)+'%');
    if(y>.70){bubble.classList.add('above');bubble.style.bottom=((1-y)*100)+'%';}
    else bubble.style.top=((y+h)*100)+'%';
    if(note.openRevision){
      const control=make('button','archived-show-revision',tr('View revision'));control.type='button';
      control.onclick=note.openRevision;bubble.append(control);
    }
    layers.get(note.first).append(bubble);
  }
  if(jump)go(note.first,anchor?anchor[2]*(pages[note.first-1]?.h||0):0,.27,true);
  return true;
}
function openReview(i,locationId=null){
  switchTab('diff');setRail(true);selectChange(i,locationId);
  if(locationId)showRevisionRow(i,locationId);
}
function showRevisionRow(i,locationId){
    const info=sidebar.querySelector('[data-edit-details="'+i+'"]');if(!info)return;
    info.open=true;
    const row=info.querySelector('[data-change-detail="'+locationId+'"]');
    if(row)sidebar.scrollTop+=row.getBoundingClientRect().top-sidebar.getBoundingClientRect().top-24;
}
function insertMarks(p){
  const host=make('div','marks'), active=curEdit===0, current=revisionCursor.current()?.id;
  for(const [id,edit,mark,k] of p.marks){
    const [,x,y,w,h,gap]=mark;
    const b=make('button','mark '+edit.kind+(active?' active':'')+(id===current?' nav-current':''));
    b.dataset.edit=0;b.dataset.location=id;b.hidden=!active;
    Object.assign(b.style,{left:(x/p.w*100)+'%',top:(y/p.h*100)+'%',width:(w/p.w*100)+'%',height:(h/p.h*100)+'%'});
    b.title=edit.kind==='format'?(formatName(edit.format)||tr('Formatting'))+(tr('colonSeparator'))+edit.new:[edit.old&&tr('Original: ')+edit.old,edit.new&&tr('Revised: ')+edit.new].filter(Boolean).join('\n');
    b.setAttribute('aria-label',b.title);
    b.onclick=()=>openReview(0,id);
    if(!labelsByEdit.has(edit))labelsByEdit.set(edit,/^(delete|format)$/.test(edit.kind)?new Map():distributeOldText(edit.old,edit.marks,oldWidth));
    const part=labelsByEdit.get(edit).get(k);
    if(edit.old&&edit.kind!=='format'&&(!labelsByEdit.get(edit).size||part?.complete===false)){
      b.title=tr('Click for full text\n')+b.title;b.setAttribute('aria-label',b.title);
    }
    if(part&&gap>.45){
      const label=make('span','old'), txt=make('span','oldText',part.text);
      txt.dataset.fontRatio=String(part.font/h);label.setAttribute('aria-hidden','true');
      Object.assign(label.style,{height:((gap-.32)/h*100)+'%',bottom:((h+.45)/h*100)+'%'});
      label.append(txt);b.append(label);
    }
    host.append(b);
  }
  for(const [id,r] of p.changedAttachments){
    const b=make('span','mark asset-mark'+(active?' active':'')+(id===current?' nav-current':''));
    b.dataset.edit=0;b.dataset.location=id;b.hidden=!active;b.title=tr('Changed attachment: ')+r.path;
    b.setAttribute('aria-hidden','true');
    Object.assign(b.style,{left:(r.x/p.w*100)+'%',top:(r.y/p.h*100)+'%',width:(r.w/p.w*100)+'%',height:(r.h/p.h*100)+'%'});
    host.append(b);
  }
  p.el.append(host);
  for(const t of host.querySelectorAll('.mark:not([hidden]) .oldText'))fitOld(t);
}
function setRevisionOverlay(s){
  const incoming=Array.isArray(s.diff)?s.diff:[], attachments=Array.isArray(s.attachmentDiff)?s.attachmentDiff:[];
  const revisions=indexRevision(incoming,attachments,s.pages);
  const grouped=!s.revisionsHidden&&!s.annotationHistoryView&&!!(s.annotationRevision||s.proofRevision||revisions.locations.length||s.textDiffPending);
  labelsByEdit=new WeakMap();
  data={...s,diff:grouped?[{locations:revisions.locations}]:[]};
  for(const p of pages){
    p.marks=grouped?revisions.pages[p.num-1].marks:[];
    p.changedAttachments=grouped?revisions.pages[p.num-1].attachments:[];
  }
  get('badge').textContent=data.diff.length;get('badge').dataset.positive=String(data.diff.length>0);
}
function replaceRevisionOverlay(id,items,fallback=false){
  if(state?.rev!==id||data?.rev!==id||!Array.isArray(items))return;
  const selected=curEdit, priorLocation=revisionCursor.current();
  state={...state,diff:items,textDiffPending:false,textDiffFallback:fallback};setRevisionOverlay(state);
  const kept=priorLocation?.kind==='asset'?priorLocation.id:null;
  if(tab==='diff')switchTab('diff');
  selectChange(selected<0?-1:Math.min(selected,data.diff.length-1),kept);
  for(const p of pages)if(p.done){p.el.querySelector(':scope > .marks')?.remove();insertMarks(p);}
}
function dispose(p){
  sharp.releasePage(p);
  p.key++;p.task?.cancel();p.textTask?.cancel();p.task=null;p.textTask=null;
  p.el.classList.remove('ready');p.done=false;
  for(const c of p.el.querySelectorAll('canvas')){c.width=0;c.height=0}
  // Geometry is normalized to the page; marks survive canvas eviction and zoom.
  p.el.replaceChildren(...p.el.querySelectorAll(':scope > .annotation-layer'));
  if(!p.busy)p.page?.cleanup();
}
function layout(keep=true,schedulePaint=true){
  if(!data||!doc||!pages.length||!stage.clientWidth)return;
  const layoutNow=zoom+':'+stage.clientWidth+':'+(zoom==='page'?stage.clientHeight:0);
  if(keep&&layoutNow===layoutKey){position();if(schedulePaint)schedule();return}
  const old=pages[activePage-1], localY=old?(stage.scrollTop-old.el.offsetTop)/Math.max(.01,old.scale||scale):0;
  const horizontal=stage.scrollWidth>stage.clientWidth+8;
  const center=(stage.scrollLeft+stage.clientWidth/2)/Math.max(1,stage.scrollWidth),fill=zoom==='fit';
  stack.classList.toggle('fill-width',fill);stage.classList.toggle('fill-width',fill);
  stack.style.paddingInline=fill?'0':stage.clientWidth<745?'6px':'22px';
  get('percent').textContent=fill?tr('Fit width'):zoom==='page'?tr('Fit page'):Math.round(Number(zoom)*100)+'%';
  get('zoom').value=String(zoom);
  for(const p of pages){
    dispose(p);p.error=false;p.scale=sizeFor(p);
    p.el.style.width=(fill?stage.clientWidth:p.w*p.scale)+'px';p.el.style.height=(p.h*p.scale)+'px';
    p.el.style.setProperty('--total-scale-factor',String(p.scale));
  }
  layoutKey=layoutNow;scale=(old||pages[0]).scale;
  get('less').disabled=(!fill&&scale<=.32);get('more').disabled=(!fill&&scale>=4);
  if(keep&&old)stage.scrollTop=old.el.offsetTop+localY*old.scale;
  stage.scrollLeft=fill?0:horizontal?stage.scrollWidth*center-stage.clientWidth/2:(stage.scrollWidth-stage.clientWidth)/2;
  if(schedulePaint){position();schedule()}
}
function viewportNeedsPage(p){
  const a=p.el.getBoundingClientRect(),b=stage.getBoundingClientRect();
  return Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>8;
}
function firstReadable(){
  const perf=openingPerf;
  if(!perf||perf.done||perf.queued||!perf.targets.length||perf.targets.some(p=>!p.done))return;
  perf.queued=true;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    if(openingPerf!==perf)return;
    if(perf.targets.some(p=>!p.done||!viewportNeedsPage(p))){perf.queued=false;return;}
    const paint=performance.now();
    perf.done=true;perf.wallMs=paint-perf.started;perf.afterBytesMs=paint-perf.downloadedAt;
    perf.responseMs=perf.headerAt-perf.request;perf.transferMs=perf.downloadedAt-perf.headerAt;
    perf.blockingTransferMs=Math.max(0,perf.downloadedAt-Math.max(perf.headerAt,perf.consumerReadyAt));
    perf.preRequestMs=perf.request-perf.started;perf.afterParserMs=paint-perf.documentReadyAt;
    perf.pageList=perf.targets.map(p=>p.num).join(',');
    perf.drawMs=Math.max(...perf.targets.map(p=>p.drawStats?.[1]??0));
    perf.pageReadMs=Math.max(...perf.targets.map(p=>p.drawStats?.[0]??0));
    markOpening(stage,perf);
    if(!get('diagnostics').hidden&&state)diagnostics(state);
    schedule();
  }));
}
function markOpening(node,p){
 node.dataset.page=String(p.page);node.dataset.totalMs=String(Math.round(p.wallMs));node.dataset.responseMs=String(Math.round(p.responseMs));
 node.dataset.transferMs=String(Math.round(p.transferMs));node.dataset.afterBytesMs=String(Math.round(p.afterBytesMs));
 node.dataset.blockingTransferMs=String(Math.round(p.blockingTransferMs));
 node.dataset.visiblePages=p.pageList;node.dataset.drawMs=String(Math.round(p.drawMs));node.dataset.pageReadMs=String(Math.round(p.pageReadMs));
 node.dataset.decodeMs=String(Math.round(p.decodeMs));node.dataset.beforeRequestMs=String(Math.round(p.preRequestMs));
 node.dataset.parseMs=String(Math.round(p.documentReadyAt-p.parserStartedAt));node.dataset.afterParserMs=String(Math.round(p.afterParserMs));
 node.dataset.current=String(!!p.current);
}
// Preserve the rendered PDF's existing link appearance. The hotspots only
// supply interaction and are discarded with the page's other transient layers.
async function renderPdfLinks(p,page,viewport,sourceDoc,stale){
  const annotations=await page.getAnnotations({intent:'display'});
  if(stale())return;
  const links=pdfLinkHotspots(annotations,viewport);
  if(!links.length)return;
  const host=make('div','pdf-link-layer');
  for(const {url,dest,rect:[x,y,w,h]} of links){
    const a=make('a','pdf-link');
    Object.assign(a.style,{left:(x*100)+'%',top:(y*100)+'%',width:(w*100)+'%',height:(h*100)+'%'});
    a.draggable=false;
    if(url){
      a.href=url;a.target='_blank';a.rel='noopener noreferrer';
      a.title=url;a.setAttribute('aria-label',url);
    }else{
      a.href='#';a.title=tr('Go to PDF destination');a.setAttribute('aria-label',a.title);
      a.onclick=async e=>{
        e.preventDefault();
        const target=await resolvePdfDestination(sourceDoc,dest);
        // Never navigate a replacement proof if the old link resolves late.
        if(doc!==sourceDoc||!a.isConnected)return;
        if(!target){toast(tr('PDF link destination is unavailable'));return}
        go(target.page,target.y,.09,false);
        const sheet=pages[target.page-1],max=stage.scrollWidth-stage.clientWidth;
        if(target.x!==null&&max>0){
          const offset=sheet.el.getBoundingClientRect().left-stage.getBoundingClientRect().left+stage.scrollLeft-stage.clientLeft;
          stage.scrollLeft=revisionScrollLeft(stage.scrollLeft,stage.clientWidth,offset,sheet.scale||scale,target.x,0,max);
        }
      };
    }
    host.append(a);
  }
  p.el.append(host);
}
async function render(p){
  if(p.done||p.busy||!doc)return;
  p.busy=true;renders++;
  const key=p.key, gen=generation, sourceDoc=doc;
  const stale=()=>key!==p.key||gen!==generation;
  try{
    const fetchStarted=performance.now(),page=await sourceDoc.getPage(p.num);if(stale())return;
    const drawStarted=performance.now();
    p.page=page;
    const viewport=page.getViewport({scale:p.scale||scale});
    const c=document.createElement('canvas');
    const out=Math.min(Math.max(1.9,devicePixelRatio),Math.sqrt(11500000/(viewport.width*viewport.height)),4096/Math.max(viewport.width,viewport.height));
    c.width=Math.max(1,Math.min(4096,Math.floor(viewport.width*out+1e-7))); c.height=Math.max(1,Math.min(4096,Math.floor(viewport.height*out+1e-7)));
    p.baseDensity=Math.min(c.width/viewport.width,c.height/viewport.height);
    const ctx=c.getContext('2d',{alpha:false});
    p.task=page.render({canvasContext:ctx,viewport,transform:[c.width/viewport.width,0,0,c.height/viewport.height,0,0],background:'#fff'});
    await p.task.promise;
    if(stale())return;
    p.drawStats=[drawStarted-fetchStarted,performance.now()-drawStarted];
    p.el.append(c);p.el.classList.add('ready');p.done=true;
    insertMarks(p);
    firstReadable();
    // The transparent layer is only for selection. The displayed content is the rendered PDF.
    const layer=make('div','textLayer');
    p.el.insertBefore(layer,c.nextSibling);
    const text=new PDF.TextLayer({textContentSource:page.streamTextContent(),container:layer,viewport});
    p.textTask=text;
    await text.render();
    if(!stale())await renderPdfLinks(p,page,viewport,sourceDoc,stale);
  }catch(e){
    if(stale()||/cancel|abort/i.test(String(e)))return;
    console.warn('Page '+p.num,e);
    if(!p.done){p.error=true;if(openingPerf?.targets.includes(p))openingPerf.failed=true;toast(tr('Page ')+p.num+tr(' is unavailable. Download the PDF to view it.'))}
  }finally{
    renders--;p.busy=false;p.task=null;p.textTask=null;schedule();
  }
}
function schedule(){
  sharp.request();
  if(!pages.length)return;
  const top=stage.scrollTop, bottom=top+stage.clientHeight, middle=(top+bottom)/2;
  let candidates=[];
  for(const p of pages){
    const y=p.el.offsetTop,h=p.el.offsetHeight;
    if(y+h<top-1.8*h||y>bottom+1.8*h){if(p.done||p.task)dispose(p)}
    else if(y+h>top-.67*h&&y<bottom+.67*h&&!p.done&&!p.busy&&!p.error)candidates.push([p,Math.abs(y+h/2-middle)])
  }
  const opening=openingPerf&&!openingPerf.done&&!openingPerf.failed?openingPerf:null;
  const priority=p=>opening?.targets.includes(p)?(opening.page===p.num?0:1):2;
  const restoring=opening?.targets.every(viewportNeedsPage);
  candidates.sort((a,b)=>priority(a[0])-priority(b[0])||a[1]-b[1]);
  for(const [p] of candidates){if(renders>=2)break;if(restoring&&!opening.targets.includes(p))break;render(p)}
  firstReadable();
}
function changeZoom(v){
  if(!data)return;
  zoom=v;layout();
}
function bump(f){
  if(!data)return;
  const z=clamp(Math.round(scale*.75*f*100)/100,.24,3);
  changeZoom(z);
}


function diagnostics(s){
  const info=get('info');info.replaceChildren();
  if(s.error)info.append(make('p','',localError(s.error)));
  if(openingPerf?.done&&openingPerf.rev===s.rev){
    const p=openingPerf,sec=ms=>(ms/1000).toFixed(2);
    const row=make('p','proof-time',tr('Time to readable view (pages ')+p.pageList.replaceAll(',',tr('listSeparator'))+tr('): ')+sec(p.wallMs)+tr(' s, response ')+sec(p.responseMs)+tr(' s, transfer ')+sec(p.transferMs)+tr(' s, rendering ')+sec(p.afterBytesMs)+tr(' s. ')+(p.current?'':tr('Previous proof.')));
    markOpening(row,p);
    info.append(row);
  }
  const force=lastForceCheck?.rev===s.rev&&!s.historical?lastForceCheck:null;
  const trace=force??s.historicalTiming;
  if(trace){
    const sec=ms=>(ms/1000).toFixed(2);
    const row=make('p','proof-time',compileTiming(force,trace));
    row.dataset.compileKind=force?'force':'temporary';row.dataset.wallMs=String(Math.round(trace.wallMs));
    row.dataset.localMs=String(Math.round(trace.localMs));row.dataset.texMs=String(Math.round(trace.texMs));row.dataset.verifyMs=String(Math.round(trace.verifyMs));
    row.dataset.inputMs=String(Math.round(trace.inputMs));row.dataset.engineMs=String(Math.round(trace.engineMs));
    info.append(row);
  }
  if(s.updated){
    info.append(make('p','',(s.live?tr('Saved proof'):tr('Static proof'))+' '+new Date(s.updated).toLocaleString(locale,{hour12:false})));
    if(Number.isFinite(s.duration))info.append(make('p','','pdfLaTeX '+counted(s.passes,' passes, ')+s.duration.toFixed(2)+tr(' s\n')));
    if(Number.isFinite(s.readSeconds))info.append(make('p','',tr('Source and proof preparation: ')+s.readSeconds.toFixed(2)+tr(' s. ')));
    info.append(make('p','',tr('Total: ')+s.pages.length+tr(' pages, ')+s.figures.length+tr(' figures. ')+(s.prev?tr('Previous version: ')+s.prevCount+tr(' pages. '):'')+tr('Downloaded PDFs exclude revision marks.')));
  }
  if(s.warnings?.length){
    info.append(make('p','',tr('Compilation warnings')));
    for (const w of s.warnings){
      const row=make(w.p?'button':'div','warnrow');
      row.append(make('strong','',tr(w.type)+(w.p?tr(', p. ')+w.p+tr('pageSuffix'):'')+(w.line?tr(', source line ')+w.line+(english()?'':tr(' lines')):'')),make('small','',tr(w.label)));
      if(w.p)row.onclick=()=>{setDiagnostics(false);go(w.p)};
      info.append(row)
    }
  }
}
function setSync(phase,label){
 const foot=get('foot'),node=get('syncLabel');
 if(foot.dataset.phase!==phase)foot.dataset.phase=phase;
 if(node.textContent!==label)node.textContent=label;
}
function renderFoot(s){
  get('foot').title=s.updated?tr('Compilation details: ')+new Date(s.updated).toLocaleTimeString(locale,{hour12:false}):tr('View compilation details and warnings');
  if(s.rev){
    const n=s.warnings?.length||0;
    const label=(s.pages[0][0]===612&&s.pages[0][1]===792?'Letter':s.pages[0].map(Math.round).join(' × ')+' pt')+' '+s.pages.length+(english()?(s.pages.length===1?' page':' pages'):tr('pageSuffix'));
    get('footText').textContent=label+(n?' '+counted(n,' warnings'):'');
    get('foot').classList.toggle('warn',!!n);
    get('foot').querySelector('use').setAttribute('href',n?'#warn':'#page');
  }
}
function status(s){
  const phase=s.live===false?'static':s.phase;
  setSync(phase,({ready:tr('Synced'),checking:tr('Checking'),building:tr('Compiling'),dirty:tr('Syncing'),error:tr('Compilation failed'),offline:tr('Offline'),static:tr('Static proof')})[phase]||phase);
  renderFoot(s);
  const trouble=phase==='error'||phase==='offline';
  get('alert').hidden=!trouble;
  if(trouble)get('alert').querySelector('span').textContent=(phase==='offline'?tr('Disconnected, retrying'):tr('Compilation failed'))+(data?tr('. Showing previous proof.'):tr('fullStop'));
  if(!state||s.rev!==state.rev||s.phase!==state.phase||s.error!==state.error)diagnostics(s);
  state=s;
}
async function mount(s,pathOrBytes,bookmark,alive,timing){
  const parserStartedAt=performance.now();
  let content;
  if(typeof pathOrBytes==='string'){
    const raw=await fetch(pathOrBytes,{cache:'no-store',credentials:'same-origin'});
    if(!raw.ok)throw Error(tr('PDF request failed: ')+raw.status);
    content=await decodeEnvelope(raw);
  }else content=pathOrBytes.slice();
  if(window.crypto?.subtle&&s.pdfHash){
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',content))].map(x=>x.toString(16).padStart(2,'0')).join('');
    if(s.pdfHash!==digest)throw Error(tr('PDF and revision versions differ. Retrying.'));
  }
  const actualPdf=new Blob([content],{type:'application/pdf'});
  const request=PDF.getDocument({data:content,worker:warmPdfWorker(),isEvalSupported:false,standardFontDataUrl:new URL('./vendor/standard_fonts/',location).href,
    wasmUrl:new URL('./vendor/wasm/',location).href,iccUrl:new URL('./vendor/iccs/',location).href,
    useSystemFonts:true,disableAutoFetch:false,enableXfa:false,stopAtErrors:true});
  const next=await request.promise;
  const documentReadyAt=performance.now();
  if(next.numPages!==s.pages.length){await next.destroy();throw new Error(tr('PDF page count differs from the build record'))}
  if(!alive()){await next.destroy();return}
  const priorDoc=doc, initial=!doc, previousP=activePage;
  const y=pages[previousP-1]?(stage.scrollTop-pages[previousP-1].el.offsetTop)/Math.max(pages[previousP-1].scale||scale,.01):0;
  const x=stage.scrollLeft/Math.max(1,stage.scrollWidth-stage.clientWidth);
  const place=bookmark??(initial?{}:{page:previousP,y,x,zoom});
  if(/^(fit|page|(?:0\\.\\d+|[1-3](?:\\.\\d+)?))$/.test(String(place.zoom)))zoom=String(place.zoom);
  clearTouch();generation++;for(const p of pages)dispose(p);
  if(route)URL.revokeObjectURL(route);
  doc=next;route=URL.createObjectURL(actualPdf);displayedPdf=s.pdfHash?{id:s.rev,blob:actualPdf}:null;stack.replaceChildren();hide(get('quoteTools'));
  activePage=clamp(Number(place.page)||1,1,s.pages.length);
  for(const k of ['page','totalMs','responseMs','transferMs','blockingTransferMs','afterBytesMs','decodeMs','beforeRequestMs','parseMs','afterParserMs','current','visiblePages','drawMs','pageReadMs'])delete stage.dataset[k];
  openingPerf=timing?{...timing,parserStartedAt,documentReadyAt,rev:s.rev,page:activePage,targets:[],done:false,queued:false}:null;
  get('total').textContent=s.pages.length;
  get('download').href=route;
  get('download').download=(s.path||'proof.tex').split('/').at(-1).replace(/\.tex$/i,s.historical?tr('-earlier-proof.pdf'):'.pdf');
  pages=s.pages.map(([w,h],i)=>{
    const el=make('section','sheet');el.id='page-'+(i+1);el.dataset.p=i+1;
    el.setAttribute('aria-label',tr('Page ')+(i+1)+tr('pageSuffix'));stack.append(el);
    return {el,num:i+1,w,h,marks:[],changedAttachments:[],key:0,done:false,busy:false,error:false};
  });
  setRevisionOverlay(s);
  const target=activePage;
  hide(get('loading'));layout(false,false);
  curEdit=-1;switchTab(tab);selectChange(data.diff.length?0:-1);if(activeAnnotation)annotationMark(activeAnnotation);
  if(Number.isFinite(place.y)){
    stage.scrollTop=pages[target-1].el.offsetTop+(pages[target-1].scale||scale)*place.y;
    if(zoom!=='fit'&&Number.isFinite(place.x))stage.scrollLeft=place.x*Math.max(0,stage.scrollWidth-stage.clientWidth);
  }else go(target,0,.09,false);
  if(openingPerf)openingPerf.targets=pages.filter(viewportNeedsPage);
  status(s);
  if(priorDoc)priorDoc.destroy().catch(()=>{});
  get('number').value=activePage;position();schedule();
}
get('prevPage').onclick=()=>go(activePage-1);
get('nextPage').onclick=()=>go(activePage+1);
get('railToggle').onclick=()=>{setRail(true);get('railClose').focus()};
get('railClose').onclick=()=>{setRail(false);get('railToggle').focus()};
get('veil').onclick=()=>setRail(false);
get('number').onfocus=e=>e.target.select();
get('number').onchange=e=>{go(e.target.value);e.target.value=activePage};
get('number').onkeydown=e=>{if(e.key==='Enter')e.target.blur();if(e.key==='Escape'){e.target.value=activePage;e.target.blur()}};
get('less').onclick=()=>bump(1/1.2);
get('more').onclick=()=>bump(1.2);
get('zoom').onchange=e=>changeZoom(e.target.value);
get('mode').onclick=()=>selectChange(curEdit>=0?-1:(data?.diff.length?0:-1));
get('prevChange').onclick=()=>revisionCursor.step(-1);
get('nextChange').onclick=()=>revisionCursor.step(1);
get('whichChange').onclick=()=>openReview(curEdit,revisionCursor.current()?.id);
function setDiagnostics(open){get('diagnostics').hidden=!open;get('foot').setAttribute('aria-expanded',String(open));if(open&&state)diagnostics(state);}
get('foot').onclick=get('showError').onclick=()=>setDiagnostics(get('diagnostics').hidden);
get('closeInfo').onclick=()=>setDiagnostics(false);
for(const id of ['outline','figures','diff','files','annotations','settings'])get('tab-'+id).onclick=()=>switchTab(id);
// A PDF's transparent text runs are absolutely positioned. In a gutter Chromium can
// place the caret at the end of the whole layer. Map a mouse drag to the visible runs,
// then use an ordinary Selection so highlighting and copying still use the PDF text.
let proofDrag=null, proofPointerType='', suppressMarkClick=false, proofDragFrame=0, quote='';
const lineDistance=(value,lo,hi)=>Math.max(lo-value,value-hi,0);
const textRun=n=>n?.nodeType===Node.TEXT_NODE&&n.parentElement?.matches('.textLayer span')&&n.data.trim();
function browserCaret(x,y){
  const p=document.caretPositionFromPoint?.(x,y);
  if(p)return {node:p.offsetNode,offset:p.offset};
  const r=document.caretRangeFromPoint?.(x,y);
  if(r)return {node:r.startContainer,offset:r.startOffset};
}
function runBoxes(layer,cache){
  if(cache.has(layer))return cache.get(layer);
  const origin=layer.getBoundingClientRect(), range=document.createRange();
  const boxes=[], nodes=new Map();
  for(const span of layer.querySelectorAll('span')){
    const node=span.firstChild;
    if(!textRun(node))continue;
    range.selectNodeContents(node);
    const r=range.getBoundingClientRect();
    if(r.width<.1||r.height<.1)continue;
    const box={node,left:r.left-origin.left,right:r.right-origin.left,top:r.top-origin.top,bottom:r.bottom-origin.top,h:r.height};
    boxes.push(box);nodes.set(node,box);
  }
  const geometry={boxes,nodes};cache.set(layer,geometry);
  return geometry;
}
function closestRunOffset(node,x,y){
  const r=document.createRange();
  const center=i=>{
    r.setStart(node,i);r.collapse(true);
    const b=r.getBoundingClientRect();
    return [b.left+b.width/2,b.top+b.height/2];
  };
  let lo=0,hi=node.length;
  const a=center(lo),b=center(hi),dx=b[0]-a[0],dy=b[1]-a[1];
  if(dx*dx+dy*dy<.001)return lo;
  const project=p=>(p[0]-a[0])*dx+(p[1]-a[1])*dy, aim=project([x,y]);
  while(hi-lo>1){
    const m=(lo+hi)>>1;
    if(project(center(m))<aim)lo=m;else hi=m;
  }
  // Don't split a UTF-16 surrogate pair when the browser couldn't provide a caret.
  if(lo>0&&/[\uDC00-\uDFFF]/.test(node.data[lo]))lo--;
  if(hi<node.length&&/[\uDC00-\uDFFF]/.test(node.data[hi]))hi++;
  return Math.abs(aim-project(center(lo)))<=Math.abs(project(center(hi))-aim)?lo:hi;
}
function localCaret(layer,cx,cy,cache,last=null,near=false,strictGap=false){
  const {boxes,nodes}=runBoxes(layer,cache);
  if(!boxes.length)return;
  const {left,top}=layer.getBoundingClientRect(), x=cx-left,y=cy-top;
  const runScale=Number(layer.parentElement.style.getPropertyValue('--total-scale-factor'))||scale;
  const rowHit=b=>{
    const guard=strictGap?Math.min(2.2,b.h*.15):0;
    return y>=b.top+guard&&y<=b.bottom-guard;
  };
  const raw=browserCaret(cx,cy), rawBox=nodes.get(raw?.node);
  if(rawBox&&lineDistance(x,rawBox.left,rawBox.right)<.5&&(strictGap?rowHit(rawBox):lineDistance(y,rawBox.top,rawBox.bottom)<.5))
    return {...raw,layer};

  // In the actual white gap keep the row already under the drag. A new row
  // takes over once the mouse reaches it. This also works when dragging upward.
  const previous=last?.layer===layer?nodes.get(last.node):null;
  const aimY=previous&&(strictGap||lineDistance(y,previous.top,previous.bottom)<=Math.max(2,previous.h*.60))
    &&!boxes.some(b=>rowHit(b)&&lineDistance(x,b.left,b.right)<=Math.max(18,b.h*2))
    ?(previous.top+previous.bottom)/2:y;
  let best,bestScore=Infinity;
  for(const b of boxes){
    const score=lineDistance(aimY,b.top,b.bottom)+.12*Math.min(25*runScale,lineDistance(x,b.left,b.right));
    if(score<bestScore){bestScore=score;best=b}
  }
  if(near&&((strictGap?!rowHit(best):lineDistance(y,best.top,best.bottom)>Math.max(4,8*runScale))||
            lineDistance(x,best.left,best.right)>Math.max(4,12*runScale)))return;
  const sx=left+clamp(x,best.left+.1,best.right-.1), sy=top+(best.top+best.bottom)/2;
  const snapped=browserCaret(sx,sy);
  return {node:best.node,offset:snapped?.node===best.node?snapped.offset:closestRunOffset(best.node,cx,cy),layer};
}
function dragCaret(x,y,d){
  const box=stage.getBoundingClientRect();
  x=clamp(x,box.left+1,box.right-2);y=clamp(y,box.top+1,box.bottom-2);
  const sheet=document.elementFromPoint(x,y)?.closest('.sheet');
  // If the page underneath is still drawing, keep the current end for now.
  let layer=sheet?.querySelector('.textLayer');
  if(sheet&&!layer)return;
  if(!layer){
    let nearest=Infinity;
    for(const p of pages){
      const candidate=p.el.querySelector('.textLayer');
      if(!candidate)continue;
      const r=p.el.getBoundingClientRect(), distance=lineDistance(y,r.top,r.bottom);
      if(distance<nearest){nearest=distance;layer=candidate}
    }
  }
  if(!layer)return;
  if(d.touch&&d.end?.node?.isConnected&&layer!==d.end.layer)
    return localCaret(layer,x,y,d.boxes,null,true,true)||d.end;
  return localCaret(layer,x,y,d.boxes,d.end,false,!!d.touch);
}
function extendProofSelection(d){
  if(!d.anchor.node.isConnected)return;
  const end=dragCaret(d.x,d.y,d);
  if(!end||(end.node===d.end?.node&&end.offset===d.end?.offset))return;
  getSelection().setBaseAndExtent(d.anchor.node,d.anchor.offset,end.node,end.offset);
  d.end=end;
}
function proofEdgeScroll(){
  proofDragFrame=0;
  const d=proofDrag;
  if(!d?.moved)return;
  const r=stage.getBoundingClientRect(), margin=21;
  const speed=d.y<r.top+margin?Math.max(-20,(d.y-r.top-margin)*.65):
    d.y>r.bottom-margin?Math.min(20,(d.y-r.bottom+margin)*.65):0;
  if(!speed)return;
  const previous=stage.scrollTop;
  stage.scrollTop+=speed;
  if(stage.scrollTop!==previous){
    extendProofSelection(d);
    proofDragFrame=requestAnimationFrame(proofEdgeScroll);
  }
}
// Touch deliberately uses our own endpoints; OS selection handles don't expose
// hit-test coordinates and can jump to the end of an absolute PDF text layer.
let touchRange=null,touchGesture=null,touchPaintFrame=0;
const touchInk=make('div','touch-ink');touchInk.hidden=true;touchInk.setAttribute('aria-hidden','true');document.body.append(touchInk);
const touchHandles=[tr('start'),tr('end')].map((label,index)=>{
 const b=make('button','touch-handle '+(index?'touch-end':'touch-start'));
 b.type='button';b.hidden=true;b.dataset.touchHandle=index;b.setAttribute('aria-label',tr('Drag selection ')+label);
 document.body.append(b);return b;
});
const infoPoint=(node,offset)=>({node,offset,layer:node.parentElement.closest('.textLayer')});
function touchDOMRange(){
 if(!touchRange?.every(p=>p.node.isConnected))return null;
 const r=document.createRange(),[a,b]=touchRange;
 const order=a.node===b.node?a.offset<=b.offset:!!(a.node.compareDocumentPosition(b.node)&Node.DOCUMENT_POSITION_FOLLOWING);
 const [l,h]=order?[a,b]:[b,a];r.setStart(l.node,l.offset);r.setEnd(h.node,h.offset);
 return r;
}
function touchText(r){
 const parts=[];
 for(const layer of stack.querySelectorAll('.textLayer')){
  if(!r.intersectsNode(layer))continue;
  const piece=document.createRange();piece.selectNodeContents(layer);
  if(layer.contains(r.startContainer))piece.setStart(r.startContainer,r.startOffset);
  if(layer.contains(r.endContainer))piece.setEnd(r.endContainer,r.endOffset);
  const f=piece.cloneContents();for(const br of f.querySelectorAll('br'))br.replaceWith('\n');
  parts.push(f.textContent);
 }
 return parts.join(' ');
}
function quoteSelection(){
 const r=touchDOMRange();if(!r)return getSelection();
 return {anchorNode:r.startContainer,focusNode:r.endContainer,isCollapsed:r.collapsed,rangeCount:1,getRangeAt:()=>r,toString:()=>touchText(r)};
}
function paintTouch(){
 touchPaintFrame=0;
 const r=touchDOMRange(), bounds=stage.getBoundingClientRect(),blocked=document.querySelector('dialog[open]')||document.body.dataset.screen!=='reader';
 if(!r||r.collapsed||blocked){hide(touchInk);touchHandles.forEach(hide);return}
 const clips=[], fragment=document.createRange();
 for(const layer of stack.querySelectorAll('.textLayer')){
  if(!r.intersectsNode(layer))continue;
  for(const span of layer.querySelectorAll('span')){
   const node=span.firstChild;
   if(!textRun(node)||!r.intersectsNode(node))continue;
   const lo=r.startContainer===node?r.startOffset:0,hi=r.endContainer===node?r.endOffset:node.length;
   if(lo===hi)continue;
   fragment.setStart(node,lo);fragment.setEnd(node,hi);
   for(const piece of fragment.getClientRects()){
    const l=Math.max(bounds.left,piece.left),rt=Math.min(bounds.right,piece.right),t=Math.max(bounds.top,piece.top),b=Math.min(bounds.bottom,piece.bottom);
    if(rt-l<.5||b-t<.5)continue;
    const n=make('i');Object.assign(n.style,{left:l+'px',top:t+'px',width:(rt-l)+'px',height:(b-t)+'px'});clips.push(n);
   }
  }
 }
 touchInk.replaceChildren(...clips);touchInk.hidden=!clips.length;
 touchRange.forEach((p,i)=>{
  const n=touchHandles[i],rr=document.createRange();rr.setStart(p.node,p.offset);rr.collapse(true);
  const box=rr.getBoundingClientRect();
  if(box.bottom<bounds.top||box.top>=bounds.bottom||box.left<bounds.left||box.left>bounds.right){hide(n);return}
  n.style.left=clamp(box.left,bounds.left+12,bounds.right-12)+'px';
  n.style.top=clamp(box.bottom,bounds.top,bounds.bottom-16)+'px';show(n);
 });
}
function queueTouchPaint(){if(!touchPaintFrame)touchPaintFrame=requestAnimationFrame(paintTouch)}
function clearTouch(){
 clearTimeout(touchGesture?.timer);touchGesture=null;touchRange=null;
 hide(touchInk);touchHandles.forEach(hide);
}
function touchWord(point){
 const s=point.node.data, at=clamp(point.offset,0,s.length-1);
 const seq=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'word'}).segment(s):null;
 let segment=seq?.containing(at);
 if(segment&&!segment.isWordLike&&at>0)segment=seq.containing(at-1);
 const fallback=!seq?[...s.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}\p{M}’'-]+/gu)].find(w=>point.offset>=w.index&&point.offset<=w.index+w[0].length):null;
 const lo=segment?.isWordLike?segment.index:fallback?.index??at;
 const hi=lo+(segment?.isWordLike?segment.segment.length:fallback?.[0].length??1);
 return [infoPoint(point.node,lo),infoPoint(point.node,hi)];
}
document.addEventListener('touchstart',e=>{
 if(e.touches.length!==1){if(touchGesture){clearTimeout(touchGesture.timer);touchGesture=null}queueTouchPaint();return}
 const t=e.changedTouches[0], target=e.target, grip=target.closest('.touch-handle');
 if(target.closest('#quoteTools')||document.querySelector('dialog[open]'))return;
 if(grip&&touchDOMRange()){
  const index=Number(grip.dataset.touchHandle), p=touchRange[index],r=document.createRange();
  r.setStart(p.node,p.offset);r.collapse(true);const b=r.getBoundingClientRect();
  touchGesture={id:t.identifier,index,boxes:new WeakMap(),end:p,dx:b.left-t.clientX,dy:(b.top+b.bottom)/2-t.clientY,active:true,touch:true};
  if(e.cancelable)e.preventDefault();hide(get('quoteTools'));return;
 }
 clearTouch();
 if(!target.closest('.sheet')||!target.closest('.textLayer,.mark,.pdf-link,.annotation-mark'))return;
 document.body.classList.add('proof-touch');
 const layer=target.closest('.sheet').querySelector('.textLayer');if(!layer)return;
 const g={id:t.identifier,x:t.clientX,y:t.clientY,boxes:new WeakMap(),dx:0,dy:0,index:1,active:false,touch:true};
 touchGesture=g;
 g.timer=setTimeout(()=>{
  if(touchGesture!==g)return;
  const p=localCaret(layer,g.x,g.y,g.boxes,null,true);
  if(!p||!p.node.isConnected)return;
  getSelection().removeAllRanges();touchRange=touchWord(p);g.word=touchRange.slice();g.end=touchRange[1];g.active=true;
  paintTouch();refreshQuote();
 },440);
},{capture:true,passive:false});
document.addEventListener('touchmove',e=>{
 const g=touchGesture;
 if(!g||e.touches.length!==1)return;
 const t=[...e.changedTouches].find(t=>t.identifier===g.id);if(!t)return;
 if(!g.active){
  if(Math.hypot(t.clientX-g.x,t.clientY-g.y)>8){clearTimeout(g.timer);touchGesture=null}
  return;
 }
 if(!touchDOMRange()){clearTouch();return}
 if(e.cancelable)e.preventDefault();
 const end=dragCaret(t.clientX+g.dx,t.clientY+g.dy,g);
 if(end){
  if(g.word){
   const [first,last]=g.word;
   const earlier=end.node===first.node?end.offset<first.offset:!!(end.node.compareDocumentPosition(first.node)&Node.DOCUMENT_POSITION_FOLLOWING);
   touchRange=earlier?[end,last]:[first,end];
  }else touchRange[g.index]=end;
  g.end=end;g.moved=true;hide(get('quoteTools'));queueTouchPaint();
 }
},{capture:true,passive:false});
const finishTouch=e=>{
 const g=touchGesture;if(!g||![...e.changedTouches].some(t=>t.identifier===g.id))return;
 clearTimeout(g.timer);touchGesture=null;
 if(g.active&&e.type==='touchend'&&e.cancelable)e.preventDefault();
 queueTouchPaint();refreshQuote();
};
document.addEventListener('touchend',finishTouch,{capture:true,passive:false});
document.addEventListener('touchcancel',finishTouch,{capture:true,passive:true});
document.addEventListener('contextmenu',e=>{if(document.body.classList.contains('proof-touch')&&e.target.closest('.sheet'))e.preventDefault()},{capture:true});
document.addEventListener('pointerdown',e=>{
 if(e.pointerType==='mouse'){document.body.classList.remove('proof-touch');if(!e.target.closest('#quoteTools'))clearTouch()}
},true);
addEventListener('resize',queueTouchPaint);
const touchViewport=()=>{if(touchRange){queueTouchPaint();if(!touchGesture)refreshQuote();}};
window.visualViewport?.addEventListener('resize',touchViewport,{passive:true});
window.visualViewport?.addEventListener('scroll',touchViewport,{passive:true});
addEventListener('blur',()=>{clearTimeout(touchGesture?.timer);touchGesture=null});

function refreshQuote(){
  const b=get('quoteTools');
  if(proofDrag?.moved||touchGesture?.moved){hide(b);return}
  const sel=quoteSelection();
  const el=sel?.anchorNode?.parentElement?.closest('.sheet');
  if(!el||sel.isCollapsed||!sel.rangeCount||!sel.toString().trim()||!sel.focusNode?.parentElement?.closest('.sheet')||document.querySelector('dialog[open]')){hide(b);return}
  const r=sel.getRangeAt(0).getBoundingClientRect();
  const end=sel.focusNode?.parentElement?.closest('.sheet')||el;
  if(!r.width){hide(b);return}
  const p0=Math.min(+el.dataset.p,+end.dataset.p),p1=Math.max(+el.dataset.p,+end.dataset.p);
  quote=tr('Page ')+p0+(p1===p0?'':'–'+p1)+tr(': ')+sel.toString().replace(/\s+/g,' ').trim();
  get('annotateQuote').hidden=!!data?.historical;
  show(b);
  const half=b.getBoundingClientRect().width*.5+6, height=b.offsetHeight;
  const visual=touchRange?window.visualViewport:null;
  const left=visual?.offsetLeft??0, right=left+(visual?.width??innerWidth);
  const top=Math.max(stage.getBoundingClientRect().top,visual?.offsetTop??0);
  const bottom=Math.min(stage.getBoundingClientRect().bottom,(visual?.offsetTop??0)+(visual?.height??innerHeight));
  b.style.left=(2*half<=right-left?clamp((r.left+r.right)/2,left+half,right-half):(left+right)/2)+'px';
  b.style.top=clamp(r.top>top+height+12?r.top-height-7:r.bottom+7,top+4,Math.max(top+4,bottom-height-6))+'px';
}
function selectedAnnotation(){
  const sel=quoteSelection();
  if(!sel?.rangeCount||sel.isCollapsed||!data?.rev||data.historical)return;
  const r=sel.getRangeAt(0), nodes=[sel.anchorNode,sel.focusNode].map(n=>n?.parentElement?.closest('.sheet'));
  if(nodes.some(n=>!n))return;
  const [first,last]=nodes.map(n=>+n.dataset.p).sort((a,b)=>a-b), quote=sel.toString().replace(/\s+/g,' ').trim();
  const out={proof:data.rev,first,last,quote,rects:[]};
  if(quote.length>4000||last-first>5)return out;
  const part=document.createRange();
  for(let n=first;n<=last;n++){
    const sheet=pages[n-1]?.el;if(!sheet)continue;
    const bounds=sheet.getBoundingClientRect(), items=[];
    for(const span of sheet.querySelectorAll('.textLayer span')){
      const t=span.firstChild;if(!textRun(t)||!r.intersectsNode(t))continue;
      part.setStart(t,r.startContainer===t?r.startOffset:0);part.setEnd(t,r.endContainer===t?r.endOffset:t.length);
      for(const g of part.getClientRects()){
        if(g.width<.15||g.height<.15)continue;
        const x=clamp((g.left-bounds.left)/bounds.width,0,1), y=clamp((g.top-bounds.top)/bounds.height,0,1);
        const w=clamp((g.right-bounds.left)/bounds.width-x,0,1-x),h=clamp((g.bottom-bounds.top)/bounds.height-y,0,1-y);
        if(w>0&&h>0)items.push([n,x,y,w,h]);
      }
    }
    const joined=[];
    for(const box of items){
      const before=joined.at(-1);
      if(before&&Math.abs(box[2]-before[2])<Math.min(box[4],before[4])*.32&&box[1]>=before[1]-.001&&box[1]<=before[1]+before[3]+.004){
        before[3]=Math.max(before[3],box[1]+box[3]-before[1]);
        before[4]=Math.max(before[4],box[2]+box[4]-before[2]);
      }else joined.push(box);
    }
    out.rects.push(...joined.map(z=>z.map((v,i)=>i?Math.round(v*1e6)/1e6:v)).filter(z=>z[3]>0&&z[4]>0));
  }
  return out;
}
function finishProofSelection(e){
  const d=proofDrag;
  if(!d)return;
  if(d.moved&&e?.type==='mouseup'){
    d.x=e.clientX;d.y=e.clientY;extendProofSelection(d);suppressMarkClick=true;
  }
  proofDrag=null;cancelAnimationFrame(proofDragFrame);proofDragFrame=0;
  refreshQuote();
  // An edge-scroll event can arrive just after mouseup. Restore the copy button once.
  if(d.moved)requestAnimationFrame(()=>{if(!proofDrag)refreshQuote()});
}
document.addEventListener('pointerdown',e=>{
  proofPointerType=e.pointerType;suppressMarkClick=false;
  if(!e.target.closest('#diagnostics,#showError,#foot'))setDiagnostics(false);
  if(!e.target.closest('#quoteTools'))hide(get('quoteTools'));
},true);
document.addEventListener('mousedown',e=>{
  // Leave touch, context menus, and the browser's multi-click word selection alone.
  if(e.button!==0||e.detail!==1||e.altKey||e.ctrlKey||e.metaKey||
    (proofPointerType&&proofPointerType!=='mouse')||e.sourceCapabilities?.firesTouchEvents)return;
  const mark=e.target.closest('.mark,.annotation-mark'), link=e.target.closest('.pdf-link');
  const layer=e.target.closest('.textLayer')||(mark||link)?.closest('.sheet')?.querySelector('.textLayer');
  if(!layer)return;
  const boxes=new WeakMap(), point=localCaret(layer,e.clientX,e.clientY,boxes,null,true);
  if(!point){
    if(!mark&&!link){e.preventDefault();getSelection().removeAllRanges()}
    return;
  }
  e.preventDefault();
  const sel=getSelection(), extend=e.shiftKey&&textRun(sel.anchorNode);
  const anchor=extend?{node:sel.anchorNode,offset:sel.anchorOffset,layer:sel.anchorNode.parentElement.closest('.textLayer')}:point;
  if(!mark)stage.focus({preventScroll:true});
  if(!anchor.node.isConnected||!point.node.isConnected)return;
  sel.setBaseAndExtent(anchor.node,anchor.offset,point.node,point.offset);
  proofDrag={anchor,end:point,boxes,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};
},true);
document.addEventListener('mousemove',e=>{
  const d=proofDrag;
  if(!d)return;
  if(!(e.buttons&1)){finishProofSelection();return}
  if(!d.moved&&Math.hypot(e.clientX-d.startX,e.clientY-d.startY)<2)return;
  d.x=e.clientX;d.y=e.clientY;d.moved=true;
  hide(get('quoteTools'));extendProofSelection(d);
  if(!proofDragFrame)proofDragFrame=requestAnimationFrame(proofEdgeScroll);
},true);
document.addEventListener('mouseup',e=>{if(e.button===0)finishProofSelection(e)},true);
document.addEventListener('pointercancel',finishProofSelection);
addEventListener('blur',finishProofSelection);
document.addEventListener('click',e=>{
  const mark=e.target.closest('.mark,.annotation-mark'), link=e.target.closest('.pdf-link');
  const dragged=suppressMarkClick;suppressMarkClick=false;
  if((mark||link)&&dragged||link&&e.detail!==0&&(e.shiftKey||touchDOMRange()||!getSelection().isCollapsed)){
    e.preventDefault();e.stopImmediatePropagation();return;
  }
  // A plain click on an overlapping revision still opens its detail. Ctrl/Cmd
  // click follows the underlying PDF link; links are also keyboard-focusable.
  if(mark&&(e.ctrlKey||e.metaKey)){
    const underlying=document.elementsFromPoint(e.clientX,e.clientY).find(n=>n.matches('.pdf-link'));
    if(underlying){e.preventDefault();e.stopImmediatePropagation();underlying.click()}
  }
},true);
document.addEventListener('selectionchange',refreshQuote);

get('copyQuote').onpointerdown=get('annotateQuote').onpointerdown=e=>e.preventDefault();
get('annotateQuote').onclick=()=>{const a=selectedAnnotation();hide(get('quoteTools'));if(a){clearTouch();online.addAnnotation(a);}};
get('copyQuote').onclick=async()=>{
  const text=quote;
  try{await navigator.clipboard.writeText(text);toast(tr('Text and page number copied'))}
  catch{
    const sel=getSelection(), original=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
    const box=document.createElement('textarea');box.value=text;
    Object.assign(box.style,{position:'fixed',left:'2px',top:'2px',opacity:'0',width:'1px',height:'1px'});
    document.body.append(box);box.focus({preventScroll:true});box.select();let ok=false;
    try{ok=document.execCommand('copy')}catch{}
    box.remove();stage.focus({preventScroll:true});
    if(original){sel.removeAllRanges();sel.addRange(original)}
    toast(ok?tr('Text and page number copied'):tr('Press Ctrl+C to copy the selected text'));
  }
  hide(get('quoteTools'));
};
addEventListener('keydown',e=>{
  if(e.altKey||e.metaKey||e.ctrlKey||e.target.matches('input,select,textarea')||document.body.dataset.screen!=='reader'||document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'){clearTouch();setDiagnostics(false);hide(get('quoteTools'));if(!desktop.matches)setRail(false)}
  if(e.key.toLowerCase()==='b')setRail(!rail);
  if(e.key.toLowerCase()==='d')get('mode').click();
  if(e.key.toLowerCase()==='j')revisionCursor.step(1);
  if(e.key.toLowerCase()==='k')revisionCursor.step(-1);
  if(e.key==='-'||e.key==='+')bump(e.key==='-'?1/1.2:1.2);
  if(e.key==='PageDown'||e.key==='PageUp'){e.preventDefault();go(activePage+(e.key==='PageDown'?1:-1))}
});
let raf=0;
stage.addEventListener('scroll',()=>{
  hide(get('quoteTools'));queueTouchPaint();
  if(!raf)raf=requestAnimationFrame(()=>{position();schedule();raf=0});
},{passive:true});
let rt;
new ResizeObserver(()=>{clearTimeout(rt);rt=setTimeout(()=>layout(),90)}).observe(stage);
desktop.addEventListener('change',()=>setRail(desktop.matches));
if('scrollRestoration' in history)history.scrollRestoration='manual';
setRail(rail);
const online=startOnlineProof({
  stage,sidebar,toast,switchTab,currentTab:()=>tab,openRail:()=>setRail(true),annotation:annotationMark,
  proofBytes:async rid=>displayedPdf?.id===rid?new Uint8Array(await displayedPdf.blob.arrayBuffer()):null,
  completedCheck:value=>{lastForceCheck=value;if(state&&!get('diagnostics').hidden)diagnostics(state)},
  phase:(phase,label)=>{
    setSync(phase,label);
    if(phase!=='error')hide(get('alert'));
  },
  error:msg=>status({...data,phase:'error',live:true,error:msg}),
  view:()=>{
    const p=pages[activePage-1];if(!p)return;
    return {page:activePage,y:(stage.scrollTop-p.el.offsetTop)/Math.max(.01,p.scale||scale),x:stage.scrollLeft/Math.max(1,stage.scrollWidth-stage.clientWidth),zoom};
  },
  drop:()=>{
    clearTouch();generation++;for(const p of pages)dispose(p);pages=[];stack.replaceChildren();
    if(doc)doc.destroy().catch(()=>{});doc=null;data=null;state=null;displayedPdf=null;openingPerf=null;lastForceCheck=null;curEdit=-1;activePage=1;zoom='fit';layoutKey='';
    if(route)URL.revokeObjectURL(route);route='';
    revisionCursor.show([]);hide(get('loading'));hide(get('quoteTools'));hide(get('alert'));
    get('download').removeAttribute('href');get('total').textContent='…';get('number').value='1';
    get('footText').textContent=tr('No proof yet');get('badge').textContent='0';get('badge').dataset.positive='false';
  },
  display:mount,
  visitAnnotation(id,note,aligned){
    // Late alignments must not steal focus after a manual visit, dismissal,
    // tab change, or transition to a different proof.
    if(state?.rev!==id||data?.rev!==id||tab!=='diff'||curEdit<0||revisionCursor.current())return;
    if(aligned?.some(e=>e.reflowed))replaceRevisionOverlay(id,aligned);
    const target=annotationLocation(note,data.diff[curEdit].locations,aligned);
    if(!target)return false;
    const visited=revisionCursor.visit(target.id);
    if(visited){setRail(true);showRevisionRow(curEdit,target.id);}
    return visited;
  },
  replaceRevisionOverlay,
  preparePdf:warmPdfWorker,
});

document.addEventListener('ownrefine-language',()=>{
  if(document.body.dataset.screen!=='reader')return;
  if(state){
    diagnostics(state);
    renderFoot(state);
  }else get('footText').textContent=tr('No proof yet');
  if(zoom==='fit'||zoom==='page')get('percent').textContent=zoom==='fit'?tr('Fit width'):tr('Fit page');
  labelsByEdit=new WeakMap();
  for(const p of pages){
    p.el.setAttribute('aria-label',tr('Page ')+p.num+tr('pageSuffix'));
    if(p.done){p.el.querySelector(':scope > .marks')?.remove();insertMarks(p)}
  }
  const locs=data?.diff?.[curEdit]?.locations||[],current=revisionCursor.current();
  paintRevisionCursor(current,locs.indexOf(current),locs.length);
  switchTab(tab);
});
