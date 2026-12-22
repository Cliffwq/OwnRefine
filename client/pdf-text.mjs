import * as PDF from './vendor/pdf.min.mjs';
import {extractOutline} from './outline-navigation.mjs';
import {compareText,sourceGuide} from './text-revisions.mjs';
PDF.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
const local=route=>new URL(route,location.origin).href;
const norm=s=>s.replace(/\s+/g,' ').trim();
export const pdfOpen=bytes=>PDF.getDocument({data:bytes.slice(),isEvalSupported:false,enableXfa:false,useSystemFonts:true,
  wasmUrl:local('/vendor/wasm/'),iccUrl:local('/vendor/iccs/'),standardFontDataUrl:local('/vendor/standard_fonts/')}).promise;
let paint;
const width=(s,family='serif')=>{
 if(!paint)paint=document.createElement('canvas').getContext('2d');
 paint.font='100px '+(/sans/i.test(family)?'sans-serif':/monospace/i.test(family)?'monospace':'serif');
 return paint.measureText(s).width;
};
export async function extractPdfText(bytes,includeNav,missing){
 const doc=await pdfOpen(bytes), rows=[], pages=[], figures=[], viewports=[],links=[];
 try{
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n), v=page.getViewport({scale:1}), text=await page.getTextContent();
   if(includeNav){
    viewports.push(v);
    try{
     for(const a of await page.getAnnotations({intent:'display'})){
      if(a.subtype!=='Link'||typeof a.dest!=='string'||!Array.isArray(a.rect)||a.rect.length!==4)continue;
      const [x,y,endX,endY]=PDF.Util.normalizeRect(v.convertToViewportRectangle(a.rect));
      if(endX>x&&endY>y)links.push({p:n,x,y,w:endX-x,h:endY-y,dest:a.dest});
     }
    }catch{/* Reading a proof is still possible without inspectable links. */}
   }
   pages.push([v.width,v.height]);let open;
   for(const i of text.items){
    if(!i.str)continue;
    const [a,b,c,d,x,y]=PDF.Util.transform(v.transform,i.transform);
    const h=Math.max(1,i.height||Math.hypot(c,d)), top=y-h*.83;
    if(!open||Math.abs(y-open.base)>Math.max(2,Math.min(h,open.h)*.48)){
     open={items:[],p:n,base:y,y:top,h,text:'',gap:0};rows.push(open);
    }
    const prior=open.items.at(-1);
    if(prior&&x-(prior.x+prior.w)>h*.24&&!/\s$/.test(open.text)&&!/\s/.test(i.str[0]))open.text+=' ';
    open.items.push({start:open.text.length,end:open.text.length+i.str.length,txt:i.str,x,y:top,w:Math.max(.28,i.width),h,family:text.styles[i.fontName]?.fontFamily});
    open.text+=i.str;open.y=Math.min(open.y,top);open.h=Math.max(open.h,h);
    if(i.hasEOL)open=null;
   }
   const pageRows=rows.filter(r=>r.p===n);
   pageRows.forEach((r,i)=>{
    const prev=pageRows[i-1];r.gap=prev?Math.max(0,Math.min(r.h*.81,r.y-(prev.y+prev.h)-.7)):0;
    r.key=norm(r.text);
    const match=r.key.match(/^Figure\s+([A-Z]?[.\-]?\d+)\b/);
    if(match&&!figures.some(q=>q[0]===match[1]))figures.push([match[1],n,r.y]);
   });
   page.cleanup();
  }
  const toc=includeNav?await extractOutline(doc,viewports,missing):[];
  const labels=includeNav?await doc.getPageLabels().catch(()=>null):null;
  return {rows:rows.filter(r=>r.key),pages,figures,toc,labels,links};
 }finally{await doc.destroy()}
}
function mark(row,lo,hi,deleted=false){
 const out=[];
 for(const r of row.items){
  if(r.end<=lo||r.start>=hi)continue;
  const s=Math.max(0,lo-r.start),e=Math.min(hi-r.start,r.txt.length),total=width(r.txt,r.family)||1;
  const before=width(r.txt.slice(0,s),r.family)/total*r.w, after=width(r.txt.slice(0,e),r.family)/total*r.w;
  const x=r.x+before,w=Math.max(.6,after-before);
  const previous=out.at(-1);
  if(previous&&Math.abs(previous[2]-r.y)<1.4&&x<previous[1]+previous[3]+2.8)previous[3]=Math.max(previous[3],x+w-previous[1]);
  else out.push([row.p,x,r.y,deleted?1.1:w,r.h,row.gap,'']);
  if(deleted)break;
 }
 return out;
}

export function diffPdfText(before,after,{sourceBefore=[],sourceAfter=[],stateBefore=null,stateAfter=null,captureOrigins=false}={}){
 const guides={captureOrigins,before:sourceGuide(sourceBefore,stateBefore),after:sourceGuide(sourceAfter,stateAfter)};
 if(!sourceBefore.length||!sourceAfter.length){guides.before.formats.clear();guides.after.formats.clear();}
 return compareText(before,after,mark,guides);
}
export async function compareProofPdfs(previous,current,options){
 const [before,after]=await Promise.all([extractPdfText(previous,true),extractPdfText(current,true)]);
 return diffPdfText(before,after,options);
}
