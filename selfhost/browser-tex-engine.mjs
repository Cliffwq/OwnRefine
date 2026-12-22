// This module replaces only /tex-engine.mjs in a self-hosted build.
// The PDF reader, trace map, revision and archival verification are shared.
import {fromBase64} from './bytes.mjs';
import {compileInputs,proofCompileState,sameAuxiliaryState} from './compile-reuse.mjs';
import {withTexClock,readTexClock} from './tex-clock.mjs';

let ready;
export async function engine(){
 if(!ready)ready=(async()=>{
  const r=await fetch('/engine/runtime.json',{cache:'no-store',credentials:'same-origin'});
  if(!r.ok)throw Error('The local TeX service is not ready.');
  const d=await r.json();
  if(!/^native-pdftex-[a-f0-9]{24}$/.test(d.runtime??''))throw Error('Invalid TeX runtime.');
  return {runtime:d.runtime};
 })().catch(e=>{ready=null;throw e});
 return ready;
}
export async function prepareCompiler(){const t=performance.now();await engine();return performance.now()-t}
export async function runTex(files,main,context,markedMain){
 const decoder=new TextDecoder('utf-8',{fatal:true}), start=performance.now();
 const {runtime}=await engine(), initSeconds=(performance.now()-start)/1000;
 const source=decoder.decode(files[main]), draft=markedMain?decoder.decode(markedMain):source;
 const clock=context?.projectId?withTexClock(draft,context.clock):null, text=clock?.source??draft;
 const end=/\\begin\s*\{document\}/.exec(source);
 const fingerprint=context?.projectId&&end?await compileInputs(source.slice(0,end.index),files,main):null;
 const identity=fingerprint?{engine:'pdflatex',runtime,preamble:fingerprint}:null;
 const seed=identity&&context?.loadPriorState?proofCompileState(await context.loadPriorState(),identity):null;
 const enc=new TextEncoder();
 async function perform(aux){
  const pack=new FormData(), names=Object.keys(files);
  pack.append('manifest',JSON.stringify({main,names}));
  pack.append('aux',JSON.stringify(aux?.files??{}));
  for(const [i,path] of names.entries())pack.append('file'+i,new Blob([path===main?enc.encode(text):files[path]]),'input');
  const t=performance.now();
  const r=await fetch('/engine/compile',{method:'POST',body:pack,credentials:'same-origin'});
  if(!r.ok)throw Error((await r.json().catch(()=>null))?.error??'TeX compilation failed ('+r.status+').');
  const took=(performance.now()-t)/1000, meta=await r.json();
  if(meta.runtime!==runtime){ready=null;throw Error('The TeX runtime changed during compilation. Try again.');}
  const state=identity?proofCompileState({...identity,files:meta.files},identity):null;
  return {pdf:fromBase64(meta.bytes),state,runtime,log:meta.log??'',engineLogs:[],auxUsed:meta.auxUsed,passes:meta.passes,bibRuns:meta.bibRuns,
   texSeconds:meta.seconds??took,initSeconds,clock:clock&&readTexClock(meta.log??'',clock.tag),engineLabel:'TeX Live pdfLaTeX (self-hosted)'};
 }
 if(seed){
  try{
   const result=await perform(seed);
   if(result.auxUsed===Object.keys(seed.files).length&&sameAuxiliaryState(seed,result.state))return result;
  }catch{/* Rebuild clean if the old auxiliary state isn't reusable. */}
  return {...await perform(null),auxReset:true};
 }
 return perform(null);
}

