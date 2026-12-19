import {engine,runTex,prepareCompiler} from './tex-engine.mjs';
import {pdfOpen,extractPdfText as extract,diffPdfText} from './pdf-text.mjs';
import {missingTexDestinations} from './outline-navigation.mjs';
import {textDiffSchema} from './text-revisions.mjs';
import {mapVisibleAssets,diffVisibleAssets,recordRevision} from './asset-diff.mjs';
import {isTexClock} from './tex-clock.mjs';
export {prepareCompiler};
const graphicFile=/\.(?:pdf|png|jpe?g|mps|jb2|jbig2|eps)$/i;
function samePaperLayout(a,b){
 if(!a||a.pages.length!==b.pages.length||a.rows.length!==b.rows.length)return false;
 return a.pages.every((p,i)=>p.every((v,j)=>Math.abs(v-b.pages[i][j])<.02))&&
  a.rows.every((r,i)=>{const q=b.rows[i];return r.text===q.text&&r.p===q.p&&r.items.length===q.items.length&&r.items.every((v,j)=>['x','y','w','h'].every(k=>Math.abs(v[k]-q.items[j][k])<.045))});
}
async function placedAssets(files,main,expected,precomputed){
 if(!Object.keys(files).some(p=>graphicFile.test(p)))return {map:[]};
 let placed=precomputed;
 if(!placed){
  const {traceFigureBoxes}=await import('./figure-trace.mjs');
  placed=await traceFigureBoxes(files,main,runTex);
 }
 if(placed?.complete===false||!Array.isArray(placed?.placements))throw Error('The compiler did not return figure positions.');
 if(placed.pages&&Array.isArray(expected)&&JSON.stringify(placed.pages)!==JSON.stringify(expected))throw Error('The figure tracing pass produced a different layout.');
 const inside=placed.placements.filter(r=>r.p>=1&&r.p<=expected.length&&r.x<expected[r.p-1][0]&&r.y<expected[r.p-1][1]&&r.x+r.w>0&&r.y+r.h>0);
 const {map,warning}=await mapVisibleAssets(inside,files);
 return {map,warning:[placed.warning,warning].filter(Boolean).join(' ')};
}
async function layoutDigest(doc){
 // An exact historical PDF may include different file metadata after a rebuild.
 // Compare the page boxes and every text run in PDF points, not the PDF file ID.
 const q=x=>Math.round(x*1000);
 const data=[doc.pages.map(p=>p.map(q)),doc.rows.map(r=>[r.p,r.text,r.items.map(i=>[i.txt,q(i.x),q(i.y),q(i.w),q(i.h)])])];
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data))));
 return Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
}

export async function rebuildHistoricalProof(files,main,reference,compileContext){
 if(!reference?.layoutEngine||!reference.layoutHash)throw Error('This revision lacks the layout metadata needed for accurate reconstruction.');
 const start=performance.now();
 const {runtime}=await engine();
 if(runtime!==reference.layoutEngine&&runtime!==reference.layoutEngine+'-packages-v1')throw Error('This revision used a different LaTeX runtime and cannot be reproduced accurately.');
 const initialized=performance.now();
 const restored=isTexClock(reference.layoutClock)?reference.layoutClock:null;
 const exactContext=restored?{projectId:compileContext?.projectId||'history',...compileContext,clock:restored}:compileContext;
 const result=await runTex(files,main,exactContext),checking=performance.now(),paper=await extract(result.pdf,false);
 if(restored&&(!result.clock||['year','month','day','time'].some(k=>result.clock[k]!==restored[k])))throw Error('Could not verify the original compilation date.');
 if(await layoutDigest(paper)!==reference.layoutHash)throw Error('The temporary build has different text positions. It was hidden to avoid misplaced marks.');
 const ready=performance.now();
 return {pdf:result.pdf,timing:{engineMs:initialized-start,texMs:result.texSeconds*1000,verifyMs:ready-checking,
  passes:result.passes,bibRuns:result.bibRuns,aux:result.auxUsed,localMs:ready-start}};
}

export async function checkRecompiledProof(files,main,compileContext){
 const started=performance.now(),result=await runTex(files,main,compileContext),reading=performance.now();
 const doc=await pdfOpen(result.pdf);
 try{
  return {pages:doc.numPages,timing:{engineMs:result.initSeconds*1000,texMs:result.texSeconds*1000,verifyMs:performance.now()-reading,
   passes:result.passes,bibRuns:result.bibRuns,aux:result.auxUsed,localMs:performance.now()-started}};
 }finally{await doc.destroy();}
}

export async function compileCloudProof(files,main,previous,{priorMeta,loadPriorFiles,sourceBefore=[],checkOnly=false,compileContext}={}){
 const t=performance.now();let r,precomputed=null,onePass=false,figureSeconds=0;
 const hasFigures=!checkOnly&&Object.keys(files).some(p=>graphicFile.test(p));
 if(hasFigures){
  try{
   const {prepareSinglePassFigures,finishSinglePassFigures}=await import('./figure-trace.mjs');
   const trace=prepareSinglePassFigures(files,main);
   const marked=await runTex(files,main,compileContext,trace.mainFile);
   const f=performance.now();
   precomputed=await finishSinglePassFigures(files,main,trace,marked.pdf,marked.log);
   figureSeconds=(performance.now()-f)/1000;
   if(precomputed.pdf){
    onePass=true;
    r={...marked,pdf:precomputed.pdf};
   }
  }catch{/* Fall back to the original, clean PDF and an independent figure map. */}
 }
 r??=await runTex(files,main,compileContext);
 const pdf=r.pdf, cur=await extract(pdf,true,missingTexDestinations(r.log)), prior=previous?await extract(previous,true):null;
 const decoder=new TextDecoder(),sourceAfter=Object.entries(files).filter(([p])=>sourceBefore.length===1?p===main:/\.tex$/i.test(p)).map(([,bytes])=>decoder.decode(bytes));
 const warnings=[...new Set([...r.log.split('\n'),...r.engineLogs].filter(l=>/LaTeX Warning:|Package .* Warning:|Warning--/.test(l)).map(l=>l.trim().slice(0,270)))].slice(0,35).map(label=>({type:'Typesetting',label}));
 const stateBefore=prior&&compileContext?.loadPriorState?await compileContext.loadPriorState():null;
 const meta={pages:cur.pages,toc:cur.toc,figures:cur.figures,diff:diffPdfText(prior,cur,{sourceBefore,sourceAfter,stateBefore,stateAfter:r.state}),textDiffSchema,warnings,passes:r.passes,bibRuns:r.bibRuns,auxUsed:r.auxUsed,
  engine:r.engineLabel??'Siglum v0.2.2 pdfLaTeX',texSeconds:r.texSeconds,initSeconds:r.initSeconds};
 if(r.auxReset)meta.auxReset=true;
 // A clock snapshot handles ordinary dates, not randomness or elapsed time.
 // Do not compact documents whose output could depend on those mechanisms.
 const dynamic=/\\(?:pdfelapsedtime|elapsedtime|uniformdeviate|normaldeviate|pdfrandomseed|randomseed|pdfcreationdate)(?![a-z@])/i;
 const usesClock=/\\(?:today|day|month|year|time)(?![a-z@])/i;
 if(!checkOnly&&r.runtime){
  const decoder=new TextDecoder(),text=Object.entries(files).filter(([name])=>!graphicFile.test(name)).map(([,value])=>decoder.decode(value));
  if(!text.some(x=>dynamic.test(x))&&(r.clock||!text.some(x=>usesClock.test(x)))){
   meta.layoutHash=await layoutDigest(cur);meta.layoutEngine=r.runtime;
   if(r.clock)meta.layoutClock=r.clock;
  }
 }
 if(!checkOnly){
  const startLocations=performance.now();
  try{
   const reuse=precomputed&&JSON.stringify(precomputed.pages)===JSON.stringify(cur.pages)?precomputed:null;
   const current=await placedAssets(files,main,cur.pages,reuse);meta.assetMap=current.map;
   if(hasFigures)meta.figureLocation=onePass?'same-pass':'compatibility';
   if(current.warning)warnings.push({type:'Figure placement',label:current.warning});
   if(prior&&priorMeta){
    let baseline=priorMeta.assetMap;
    if(!Array.isArray(baseline)&&loadPriorFiles){
     const old=await placedAssets(await loadPriorFiles(),main,prior.pages);
     baseline=old.map;
     meta.recoveredLegacyFigureMap=true;
     if(old.warning)warnings.push({type:'Earlier figures',label:old.warning});
    }
    if(Array.isArray(baseline)){
     meta.attachmentDiff=diffVisibleAssets(baseline,current.map);
     recordRevision(meta,{...priorMeta,assetMap:baseline},samePaperLayout(prior,cur));
    }else recordRevision(meta,priorMeta,false);
   }
  }catch(e){
   const msg=String(e.message||e).replace(/\s+/g,' ').slice(0,170);
   warnings.push({type:'Figure placement',label:'Could not reliably compare linked assets. Unverified positions are unmarked.'+(msg?' '+msg:'')});
   if(prior&&priorMeta)recordRevision(meta,priorMeta,false);
  }
  if(hasFigures)meta.figureSeconds=figureSeconds+(performance.now()-startLocations)/1000;
 }
 meta.duration=(performance.now()-t)/1000;
 return {pdf,meta,state:r.state,prevCount:prior?.pages.length||0};
}
