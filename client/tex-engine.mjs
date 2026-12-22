import './engine-wire.js';
import {compileRuntime,compileInputs,proofCompileState,sameAuxiliaryState} from './compile-reuse.mjs';
import {withTexClock,readTexClock} from './tex-clock.mjs';
const local=route=>new URL(route,location.origin).href;
const renderer='pdflatex';
let compiler,logs=[];
export async function engine(){
 if(!compiler){
  compiler=(async()=>{
   const [sdk,aux,paths,manifest]=await Promise.all([
    import('/engine/sdk/index.js'),import('/engine/sdk/storage.js'),import('/engine/sdk/project-paths.js'),
    fetch(local('/engine/runtime.json'),{credentials:'same-origin'}).then(r=>r.ok?r.json():null).catch(()=>null)
   ]);
   const {SiglumCompiler}=sdk;
   const packageEnabled=manifest?.releaseId==='tl2026-0cc2592f50103429'&&manifest?.engineVersion==='0.2.2';
   const c=new SiglumCompiler({
    wasmUrl:local('/engine/wasm/busytex.wasm'),jsUrl:local('/engine/wasm/busytex.js'),
    workerUrl:local('/engine/worker.js'),bundlesUrl:local('/engine/bundles'),
    xzwasmUrl:local('/engine/xzwasm.js'),ctanProxyUrl:packageEnabled?local('/engine/packages'):null,
    eagerBundles:{pdflatex:['tex-latex-misc']},enableCtan:packageEnabled,enableLazyFS:false,enableDocCache:false,onLog:m=>logs.push(typeof m==='string'?m:(m?.message||String(m)))
   });
   if(packageEnabled){
    // The CTAN fetcher otherwise derives its index from the package API URL.
    c.ctanFetcher.bundlesUrl=local('/engine/bundles');
    // The runtime staging deliberately disables persistent project files.
    // Reuse only successful, immutable distribution-package results in memory.
    // Across tabs, the private HTTP/R2 archive cache remains the source.
    const get=c.ctanFetcher.fetchPackage.bind(c.ctanFetcher),memo=new Map();
    c.ctanFetcher.fetchPackage=async (name,options={})=>{
     if(options.tlYear&&Number(options.tlYear)!==2026)return null;
     if(memo.has(name))return memo.get(name);
     const p=get(name,options);memo.set(name,p);
     try{const result=await p;if(!result?.files?.size)memo.delete(name);return result;}
     catch(e){memo.delete(name);throw e;}
    };
   }
   // The same-origin runtime has no on-device format store. Keep its bundled
   // format rather than scheduling a speculative background format generation.
   c.generateFormat=async()=>null;
   await c.init();return {c,aux,sdk,paths,runtime:packageEnabled?compileRuntime(manifest)+'-packages-v1':compileRuntime(manifest)};
  })().catch(e=>{compiler=null;throw e});
 }
 return compiler;
}
// Only called for a real compile after the UI decides it is needed. This lets
// engine startup and authenticated reads share the same waiting time.
export async function prepareCompiler(){const t=performance.now();await engine();return performance.now()-t}
export async function runTex(files,main,context,markedMain){
 const initStart=performance.now();
 const {c,aux,sdk,paths,runtime}=await engine();
 const initSeconds=(performance.now()-initStart)/1000;
 const decoder=new TextDecoder('utf-8',{fatal:true});
 const source=decoder.decode(files[main]),draft=markedMain?decoder.decode(markedMain):source,others=Object.create(null);
 const clockInfo=context?.projectId?withTexClock(draft,context.clock):null,texSource=clockInfo?.source??draft;
 for(const [p,b] of Object.entries(files))if(p!==main)others[p]=b;
 const preamble=sdk.extractPreamble(source);
 const fingerprint=context?.projectId&&runtime?await compileInputs(preamble,files,main):null;
 const identity=fingerprint?{engine:renderer,runtime,preamble:fingerprint}:null;
 const renderedPreamble=sdk.extractPreamble(texSource);
 const seed=identity&&context.loadPriorState?proofCompileState(await context.loadPriorState(),identity):null;
 const perform=async (reuse)=>{
  // Isolate project, the exact previous proof, and each attempt. The reading
  // path never opens the engine, and diagnostic jobs cannot warm release PDFs.
  c.runtimeKey=['proof',runtime||'unversioned',context?.projectId||'diagnostic',context?.baseProofId||'new',crypto.randomUUID()].join('-');
  const key=c.runtimeKey+':'+paths.normalizeProjectPath(main)+':'+sdk.hashPreamble(renderedPreamble);
  if(reuse)await aux.saveAuxCache(key,reuse.files);
  logs=[];
  const texStart=performance.now();
  const r=await c.compile(texSource,{engine:renderer,mainFile:main,additionalFiles:others,useCache:false});
  const texSeconds=(performance.now()-texStart)/1000;
  const engineLogs=logs.slice();
  if(!r?.success||!r.pdf?.byteLength){
   const more=[r?.error,...String(r?.log||'').split('\n').filter(l=>/(^!|error|not found)/i.test(l)).slice(0,4)].filter(Boolean).join('\n');
   throw Error(more||engineLogs.slice(-7).join('\n')||'No PDF produced');
  }
  const fresh=identity?await aux.getAuxCache(key):null;
  const state=proofCompileState({...identity,files:fresh?.files},identity);
  const auxUsed=engineLogs.map(l=>/Restored (\d+) aux files/.exec(l)).filter(Boolean).reduce((max,m)=>Math.max(max,Number(m[1])),0);
  const passes=engineLogs.map(l=>/Completed (\d+) passes/.exec(l)).filter(Boolean).reduce((max,m)=>Math.max(max,Number(m[1])),1);
  const bibRuns=engineLogs.filter(l=>/Running BibTeX/.test(l)).length;
  const log=String(r.log||'');
  return {...r,pdf:new Uint8Array(r.pdf),log,engineLogs,state,auxUsed,passes,bibRuns,runtime,texSeconds,initSeconds,clock:clockInfo&&readTexClock(log,clockInfo.tag)};
 };
 if(seed){
  try{
   const warm=await perform(seed);
   if(warm.auxUsed===Object.keys(seed.files).length&&sameAuxiliaryState(seed,warm.state))return warm;
   // A removed label can still appear to resolve during the first pass using
   // the old .aux. Only publish a warm proof if TeX reproduced its seed exactly.
  }catch{/* a bad or outdated snapshot must never block a clean compilation */}
  return {...await perform(null),auxReset:true};
 }
 return perform(null);
}
