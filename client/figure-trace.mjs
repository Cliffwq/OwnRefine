import * as PDF from './vendor/pdf.min.mjs';
import {stripClassicTrace} from './strip-classic-trace.mjs';

PDF.GlobalWorkerOptions.workerSrc ||= new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
const unwrap=v=>v instanceof Uint8Array?v:new Uint8Array(v);
const canonical=(path,from='')=>{
 const parts=[];
 for(const p of (path.startsWith('/')?path.slice(1):from+path).split('/')){
  if(!p||p==='.')continue;
  if(p==='..'){if(!parts.length)return null;parts.pop();}
  else parts.push(p);
 }
 return parts.join('/').normalize('NFC');
};
const join=(main,path)=>canonical(path,main.includes('/')?main.slice(0,main.lastIndexOf('/')+1):'');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}), emitter=new TextEncoder();
const image=/\.(?:pdf|png|jpe?g|mps|jbig2|jb2)$/i;
const preamble=(tag,logTag)=>String.raw`
${logTag?String.raw`\ifdefined\pdfobjcompresslevel\pdfobjcompresslevel=0\relax\fi`:''}
\AddToHook{begindocument/end}{\csname PPfigureInstall\endcsname}
\makeatletter
\newbox\PPfigureBox
${logTag?String.raw`\newcount\PPfigureId`:''}
\def\PPfigureInstall{%
 \ifdefined\pdfannot\ifdefined\Gin@setfile\ifdefined\includegraphics
 \let\PPfigureOriginal\includegraphics
 \let\PPfigureSetfile\Gin@setfile
 \def\Gin@setfile##1##2##3{%
  \ifGin@draft\else
   \ifnum\PPfigureActive=1\relax
     \xdef\PPfigureName{\pdfescapehex{##3}}%
   \fi
  \fi
  \PPfigureSetfile{##1}{##2}{##3}}%
 \RenewDocumentCommand\includegraphics{s o o m}{%
  \begingroup
  \def\PPfigureActive{1}\global\let\PPfigureName\@empty
  \leavevmode
  \setbox\PPfigureBox=\hbox{%
   \IfBooleanTF{##1}{\let\PPfigureCall\PPfigureStar}{\let\PPfigureCall\PPfigureOriginal}%
   \IfNoValueTF{##2}{\PPfigureCall{##4}}{%
    \IfNoValueTF{##3}{\PPfigureCall[##2]{##4}}{\PPfigureCall[##2][##3]{##4}}}}%
  \ifx\PPfigureName\@empty\else
    \ifdim\wd\PPfigureBox>0pt\relax
${logTag?String.raw`    \global\advance\PPfigureId by 1\relax
    \typeout{PPF${logTag}\space\the\PPfigureId\space\PPfigureName|}%
    \pdfannot width\wd\PPfigureBox height\ht\PPfigureBox depth\dp\PPfigureBox
      {/Subtype /Link /F 2 /Border [0 0 0] /Dest (${tag}\the\PPfigureId)}%`:String.raw`    \pdfannot width\wd\PPfigureBox height\ht\PPfigureBox depth\dp\PPfigureBox
      {/Subtype /Link /Border [0 0 0] /Dest (${tag}\PPfigureName)}%`}
    \fi
  \fi
  \box\PPfigureBox\endgroup}%
 \fi\fi\fi
}
\def\PPfigureActive{0}
\def\PPfigureStar{\PPfigureOriginal*}
\makeatother
`;

function instrument(input,marker,logTag){
 const source=decoder.decode(unwrap(input));
 // Keep a first-line %& directive (if present) first. TeX itself determines graphic names.
 const head=source.match(/^(\uFEFF?%&[^\r\n]*(?:\r\n|\n|\r))/)?.[1]||'';
 const bom=!head&&source.startsWith('\uFEFF')?'\uFEFF':'';
 return emitter.encode(head+bom+preamble(marker,logTag)+source.slice((head||bom).length));
}
function decodePath(hex){
 if(!hex||hex.length%2||!/^[0-9a-f]+$/i.test(hex))return null;
 try{
  const data=new Uint8Array(hex.length/2);
  for(let i=0;i<data.length;i++)data[i]=Number.parseInt(hex.slice(i*2,i*2+2),16);
  return decoder.decode(data).replace(/^"(.*)"$/,'$1');
 }catch{return null;}
}
const localDir=path=>new URL('./vendor/'+path+'/',import.meta.url).href;
const pdfOptions=data=>({data:unwrap(data).slice(),isEvalSupported:false,enableXfa:false,useSystemFonts:false,
 wasmUrl:localDir('wasm'),iccUrl:localDir('iccs'),standardFontDataUrl:localDir('standard_fonts')});

export function prepareSinglePassFigures(files,main){
 const uuid=crypto.randomUUID().replaceAll('-',''),marker='OwnRefineFigure'+uuid+'_',logTag=uuid.slice(0,10);
 return {mainFile:instrument(files[main],marker,logTag),marker,logTag};
}

export async function finishSinglePassFigures(files,main,trace,pdf,log){
 const patterns=new RegExp('^PPF'+trace.logTag+'[ \\t]+(\\d+)[ \\t]+([0-9A-F\\r\\n]+)\\|','gmi');
 const names=new Map();
 for(const match of log.matchAll(patterns)){
  const path=match[2].replace(/\s+/g,'');
  if(names.has(match[1])&&names.get(match[1])!==path)throw Error('Conflicting file paths for a figure marker');
  names.set(match[1],path);
 }
 const byKey=new Map(Object.keys(files).map(k=>[canonical(k),k]));
 const placements=[],pages=[],markers=[],task=PDF.getDocument(pdfOptions(pdf));
 let unresolved=0;
 try{
  const doc=await task.promise;
  for(let p=1;p<=doc.numPages;p++){
   const page=await doc.getPage(p),vp=page.getViewport({scale:1});pages.push([vp.width,vp.height]);
   for(const a of await page.getAnnotations({intent:'any'})){
    if(typeof a.dest!=='string'||!a.dest.startsWith(trace.marker))continue;
    if(a.subtype!=='Link'||a.annotationFlags!==2||!Array.isArray(a.rect))throw Error('Unsupported figure marker shape');
    markers.push({id:a.id,pageRef:page.ref,dest:a.dest});
    const raw=decodePath(names.get(a.dest.slice(trace.marker.length)));
    const path=raw&&(byKey.get(join(main,raw))||(raw.startsWith('/')&&byKey.get(canonical(raw))));
    if(!path){unresolved++;continue;}
    const box=figureRectangle(vp,a.rect);
    if(box)placements.push({path,p,...box});
   }
   page.cleanup();
  }
 }finally{await task.destroy();}
 if(!markers.length&&names.size)throw Error('Could not verify figure positions against the proof.');
 if(unresolved)throw Error('Could not match figure paths to project files.');
 const stripped=stripClassicTrace(pdf,markers,trace.marker);
 return {pdf:stripped.pdf,reason:stripped.reason,placements,pages,count:markers.length,complete:true};
}

function figureRectangle(vp,rect){
 const [l,b,r,t]=vp.convertToViewportRectangle(rect);
 const x=Math.max(0,Math.min(l,r)),y=Math.max(0,Math.min(t,b)),w=Math.min(vp.width,Math.max(l,r))-x,h=Math.min(vp.height,Math.max(t,b))-y;
 return [x,y,w,h].every(Number.isFinite)&&w>0&&h>0?{x,y,w,h}:null;
}

export async function traceFigureBoxes(files,main,compile){
 const get=files instanceof Map?key=>files.get(key):key=>files[key];
 const keys=files instanceof Map?[...files.keys()]:Object.keys(files);
 try{
  if(!keys.some(k=>image.test(k)))return {placements:[],complete:true};
  if(!get(main))return {placements:[],complete:false,warning:'Cannot locate figures without a main manuscript.'};
  const marker='OwnRefineFigure'+crypto.randomUUID().replaceAll('-','')+'_';
  const draft=files instanceof Map?new Map(files):{...files};
  const source=instrument(get(main),marker);
  if(draft instanceof Map)draft.set(main,source);else draft[main]=source;
  const {pdf}=await compile(draft,main);
  if(!pdf)return {placements:[],complete:false,warning:'Figure tracing failed. Attachment positions are hidden.'};
  const task=PDF.getDocument(pdfOptions(pdf));
  const placements=[], pages=[];
  const byKey=new Map(keys.map(k=>[canonical(k),k]));
  let unresolved=0;
  try{
   const doc=await task.promise;
   for(let p=1;p<=doc.numPages;p++){
    const page=await doc.getPage(p), vp=page.getViewport({scale:1});
    pages.push([vp.width,vp.height]);
    for(const a of await page.getAnnotations({intent:'display'})){
     if(a.subtype!=='Link'||typeof a.dest!=='string'||!a.dest.startsWith(marker)||!Array.isArray(a.rect))continue;
     const raw=decodePath(a.dest.slice(marker.length));
     const path=raw&&(byKey.get(join(main,raw))||(raw.startsWith('/')&&byKey.get(canonical(raw))));
     if(!path){unresolved++;continue}
     const box=figureRectangle(vp,a.rect);
     if(box)placements.push({path,p,...box});
    }
    page.cleanup();
   }
  }finally{await task.destroy();}
  return {placements,pages,complete:!unresolved,...unresolved?{warning:'Some figures could not be matched to project files. Their positions are hidden.'}:{}};
 }catch{return {placements:[],complete:false,warning:'Figure positions could not be verified. Showing text changes only.'};}
}

