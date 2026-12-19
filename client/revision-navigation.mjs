const ordered=(a,b)=>a[0]-b[0]||a[2]-b[2]||a[1]-b[1];
const kinds={replace:'Replacement',insert:'Insertion',delete:'Delete',format:'Formatting'};

function position(mark,sizes){
 if(!Array.isArray(mark))return null;
 const [p,x,y,w,h]=mark, page=Number.isInteger(p)&&sizes[p-1];
 if(!page||![x,y,w,h].every(Number.isFinite)||w<=0||h<=0||x>=page[0]||y>=page[1]||x+w<=0||y+h<=0)return null;
 return [p,Math.max(0,x),Math.max(0,y),Math.min(page[0],x+w)-Math.max(0,x),Math.min(page[1],y+h)-Math.max(0,y)];
}

// One target per text/format edit, regardless of how many lines or pages its
// marks occupy. A changed attachment's separate visible uses each get a target.
export function indexRevision(items,attachments,sizes){
 const pages=sizes.map(()=>({marks:[],attachments:[]})), locations=[], seen=new Set();
 for(const [i,item] of items.entries()){
  const id='text-'+i, kind=item?.kind;
  if(typeof kind!=='string'||!Object.hasOwn(kinds,kind)||!Array.isArray(item.marks))continue;
  let first;
  for(const [k,mark] of item.marks.entries()){
   const rect=position(mark,sizes);
   if(!rect)continue;
   if(!first||ordered(rect,first)<0)first=rect;
   pages[rect[0]-1].marks.push([id,item,mark,k]);
  }
  if(first)locations.push({id,kind,label:kinds[kind],rect:first,item});
 }
 for(const [i,a] of attachments.entries()){
  if(typeof a?.path!=='string'||!a.path)continue;
  const rect=position([a.p,a.x,a.y,a.w,a.h],sizes);
  if(!rect)continue;
  const key=JSON.stringify([a.path,...rect]);
  if(seen.has(key))continue;
  seen.add(key);
  const id='asset-'+i;
  pages[rect[0]-1].attachments.push([id,a]);
  locations.push({id,kind:'asset',label:'Attachment',rect,path:a.path});
 }
 locations.sort((a,b)=>ordered(a.rect,b.rect));
 return {locations,pages};
}

// Selecting or loading a batch only paints its state. Only an explicit visit
// (an arrow, keyboard shortcut or a position link) may move the PDF viewport.
export function createRevisionCursor(paint,navigate){
 let list=[], index=-1;
 const select=i=>{index=i;paint(list[i]??null,i,list.length);};
 const current=()=>list[index]??null;
 const focus=id=>{select(list.findIndex(q=>q.id===id));return current();};
 function visit(i){
  if(i<0||i>=list.length)return false;
  select(i);navigate(list[i]);return true;
 }
 return {
  current,
  show(next,id=null){list=next;focus(id);},
  step(delta){
   if(!list.length)return false;
   const d=delta<0?-1:1;
   return visit(index<0?(d===1?0:list.length-1):(index+d+list.length)%list.length);
  },
  visit(id){return visit(list.findIndex(q=>q.id===id));},
 };
}

export function revisionScrollLeft(left,width,sheetLeft,scale,x,markWidth,maxLeft){
 const start=sheetLeft+x*scale, needed=Math.min(markWidth*scale,Math.max(1,width-24));
 if(start>=left+12&&start+needed<=left+width-12)return left;
 return Math.max(0,Math.min(maxLeft,start+needed/2-width/2));
}


// A link from an archived comment is for a particular selection, not the
// first change in the batch. Never compare its page with a new PDF's page:
// paragraphs (including an otherwise identical bold paragraph) can reflow.
const compact=s=>String(s??'').normalize('NFKC').replace(/[\u00ad\u200b]/gu,'')
 .replace(/(\p{L})[-‐]\s+(?=\p{L})/gu,'$1').replace(/\s+/gu,'');
function quoteScore(quote,location){
 const old=compact(location.item?.old);
 if(!quote||!old)return 0;
 if(quote===old)return 2;
 // A selection may include a sentence around the actual edit, or only part
 // of a longer formatted passage. Short fragments need positional evidence.
 const [small,big]=old.length<quote.length?[old,quote]:[quote,old];
 return small.length>=6&&big.includes(small)?small.length/big.length:0;
}
function overlap(a,b){
 if(a[0]!==b[0])return 0;
 const x=Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]);
 const y=Math.min(a[2]+a[4],b[2]+b[4])-Math.max(a[2],b[2]);
 return x>0&&y>0?x*y/Math.min(a[3]*a[4],b[3]*b[4]):0;
}
export function annotationLocation(note,locations,aligned){
 const linked=locations.filter(l=>note.id&&l.item?.noteId===note.id);
 if(linked.length)return linked.sort((a,b)=>ordered(a.rect,b.rect))[0];
 const quote=compact(note.quote), candidates=[];
 for(const loc of locations){
  if(!loc.item||Object.hasOwn(loc.item,"noteId"))continue;
  const score=quoteScore(quote,loc);
  // A recomputed alignment can only explain an actual rendered mark. Never
  // use an array offset from a different (possibly older) overlay.
  const match=loc.item.origin??aligned?.find(e=>e.kind===loc.kind&&e.old===loc.item.old&&e.new===loc.item.new&&
    e.marks.some(m=>m[0]===loc.rect[0]&&Math.abs(m[1]-loc.rect[1])<.5&&Math.abs(m[2]-loc.rect[2])<.5))?.origin;
  let hit=-1;
  if(match?.length)hit=(note.rects??[]).findIndex(r=>match.some(o=>overlap(o,r)>.24));
  if(hit>=0||score>0)candidates.push({loc,hit,score});
 }
 // The first overlapping source line wins. On the same line use the
 // earliest rendered change, even if a later fragment has a longer quote.
 const hits=candidates.filter(c=>c.hit>=0).sort((a,b)=>a.hit-b.hit||ordered(a.loc.rect,b.loc.rect));
 const matches=candidates.filter(c=>c.score>0);
 const exact=matches.filter(c=>c.score===2);
 const fragments=matches.filter(c=>quote.includes(compact(c.loc.item.old)));
 const distinct=new Set(fragments.map(c=>compact(c.loc.item.old)));
 const start=fragments.length>1&&distinct.size===fragments.length&&fragments.length===matches.length
  ?fragments.sort((a,b)=>ordered(a.loc.rect,b.loc.rect))[0]:null;
 const found=hits[0]??(exact.length===1?exact[0]:matches.length===1?matches[0]:start);
 if(!found)return null;
 // A unique old quote can be a stale delete marker even though the words
 // survive in a green block. Resolve that ambiguity before visiting it.
 if(found.loc.kind==='delete'&&!found.loc.item.origin&&!aligned){
  const words=compact(found.loc.item.old).replace(/[.,;:!?。！？，；：]+$/u,'');
  if(words.length>=6&&locations.some(x=>compact(x.item?.new).includes(words)))return null;
 }
 return found.loc;
}
