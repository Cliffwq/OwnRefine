// A PDF outline is a bookmark tree, not necessarily a list in reading order.
// Cached proofs already contain [depth, title, physical page, y] in PDF tree order.
export function classifyOutline(toc, pages) {
 const valid=(Array.isArray(toc)?toc:[]).filter(row=>{
  if(!Array.isArray(row))return false;
  const [level,title,p,y]=row;
  return Number.isInteger(level)&&level>=1&&typeof title==='string'&&!!title.trim()&&
    Number.isInteger(p)&&p>=1&&p<=pages.length&&Number.isFinite(y);
 });
 // A shortcut can jump forward from the start, or a group of bookmark
 // links can point backward from the end. Count distinct physical pages,
 // not the number of children targeting one page. All headings within a
 // chosen page group remain individually navigable by their y coordinates.
 const runs=[];
 for(let i=0;i<valid.length;i++){
  const p=valid[i][2], last=runs[runs.length-1];
  if(last?.page===p)last.end=i+1;else runs.push({page:p,start:i,end:i+1});
 }
 const tails=[], previous=[];
 let end=-1, longest=0;
 for(let i=0;i<runs.length;i++){
  let lo=0,hi=tails.length;
  while(lo<hi){const m=(lo+hi)>>1;if(runs[tails[m]].page<runs[i].page)lo=m+1;else hi=m}
  // Prefer the earlier bookmark group for indistinguishable destinations.
  if(lo<tails.length&&runs[tails[lo]].page===runs[i].page)continue;
  previous[i]=lo?tails[lo-1]:-1;
  tails[lo]=i;
  if(lo+1>longest){longest=lo+1;end=i}
 }
 const primary=new Set();
 for(let i=end;i!==-1;i=previous[i])for(let j=runs[i].start;j<runs[i].end;j++)primary.add(j);
 const sections=[],links=[];
 for(const [i,row] of valid.entries())(primary.has(i)?sections:links).push(row);
 return {sections,links};
}

// Use document geometry, not DOM or PDF outline order. The first of two
// equivalent targets remains in front unless a more specific nested entry exists.
export function closestPreceding(rows,readingY,anchorFor) {
 let best=null, nearest=-Infinity, depth=0;
 for(const row of rows){
  const at=anchorFor(row), d=Number(row.dataset?.depth)||0;
  if(!Number.isFinite(at)||at>readingY+.5)continue;
  if(at>nearest||at===nearest&&d>depth){best=row;nearest=at;depth=d}
 }
 return best;
}

export function missingTexDestinations(finalLog) {
 // TeX's max_print_line can split a word or the destination name in two.
 const names=new Set(), flat=String(finalLog??'').replace(/\r?\n/g,'');
 const rx=/pdfTeX\s+warning\s*\(dest\)\s*:\s*name\{([^{}]{1,512})\}\s*has\s*been\s*referenced\s*but\s*does\s*not\s*exist\b/gi;
 for(const m of flat.matchAll(rx))names.add(m[1]);
 return names;
}

export async function extractOutline(doc,viewports,missing=new Set()) {
 const rows=[];
 async function visit(nodes,level) {
  for(const node of nodes||[]){
   let emitted=false;
   try{
    const named=typeof node.dest==='string', d=named?await doc.getDestination(node.dest):node.dest;
    if(Array.isArray(d)&&d[0]!=null){
     const idx=Number.isInteger(d[0])?d[0]:await doc.getPageIndex(d[0]);
     const vp=viewports[idx], mode=d[1]?.name;
     if(vp&&Number.isInteger(idx)&&typeof node.title==='string'&&node.title.trim()&&
        !(named&&missing.has(node.dest)&&idx===0&&mode==='Fit')){
      const top=mode==='XYZ'?d[3]:mode==='FitH'||mode==='FitBH'?d[2]:mode==='FitR'?d[5]:null;
      const left=mode==='XYZ'||mode==='FitR'?d[2]:null;
      const y=Number.isFinite(top)?vp.convertToViewportPoint(Number.isFinite(left)?left:vp.viewBox[0],top)[1]:0;
      if(Number.isFinite(y)){rows.push([level,node.title,idx+1,Math.max(0,Math.min(vp.height,y))]);emitted=true}
     }
    }
   }catch{/* A malformed target must not discard valid children. */}
   await visit(node.items,emitted?level+1:level);
  }
 }
 await visit(await doc.getOutline(),1);
 return rows;
}
