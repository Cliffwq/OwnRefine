import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MiB,compileBodyCap,json,limit,asRequest,sendResponse } from './http.mjs';

const run=promisify(execFile),maxFiles=500, maxInput=100*MiB,auxCap=550*1024;
const validPath=p=>typeof p==='string'&&p.length>=1&&p.length<=400&&p.normalize('NFC')===p&&
 p.split('/').every(s=>s&&s!=='.'&&s!=='..'&&!s.startsWith('.')&&!/[\x00-\x1f\x7f\\:#?%]/.test(s));
const auxSuffix=/^(?:\.(?:aux|toc|lof|lot|out|nav|snm|bbl)|-blx\.bib)$/i;
const auxPath=k=>auxSuffix.test(k)||k?.startsWith('@/')&&validPath(k.slice(2))&&/\.aux$/i.test(k);
const localCommandEnv={PATH:'/usr/local/bin:/usr/bin:/bin',TZ:'UTC',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'};
const error=(status,message)=>Object.assign(Error(message),{status});
const safely=(data,max)=>data.length<=max?data:data.slice(0,max);
const signature=state=>JSON.stringify(Object.entries(state).sort(([a],[b])=>a<b?-1:a>b?1:0));
const bibSignature=state=>signature(Object.fromEntries(Object.entries(state).filter(([k])=>/\.aux$/i.test(k)).map(([k,t])=>[k,t.split(/\r?\n/).filter(x=>/^\\(?:citation|bibstyle|bibdata|@input)\{/.test(x)).join('\n')])));
const fromDisk=async(p,cap)=>{
 try{
  const s=await stat(p);
  if(!s.isFile()||s.size>cap)return null;
  return await readFile(p);
 }catch(e){if(e.code==='ENOENT')return null;throw e}
};
async function compilerVersion(engineEnv){
 const tools=['pdflatex','bibtex'];
 const lines=await Promise.all(tools.map(async p=>(await run(p,['--version'],{env:engineEnv,timeout:5000,maxBuffer:128*1024})).stdout));
 const format=(await run('kpsewhich',['-engine=pdftex','pdflatex.fmt'],{env:engineEnv,timeout:5000})).stdout.trim();
 if(!format)throw Error('TeX Live pdfLaTeX format is missing.');
 const hash=createHash('sha256').update(lines.join('\n')).update(readFileSync(format));
 // Packaging changes should invalidate stale auxiliary files, not silently
 // redraw older PDF revisions with potentially different font metrics.
 try{hash.update(readFileSync('/var/lib/dpkg/status'))}catch{/* Native local tests may not use Debian. */}
 if(process.env.PROOF_TEX_BUILD_ID)hash.update(process.env.PROOF_TEX_BUILD_ID);
 return 'native-pdftex-'+hash.digest('hex').slice(0,24);
}
async function materialize(form,src,out){
 let m,aux;
 try{
  const raw=form.get('manifest'), seed=form.get('aux');
  if(typeof raw!=='string'||raw.length>220000||typeof seed!=='string'||Buffer.byteLength(seed)>auxCap)throw Error();
  m=JSON.parse(raw);aux=JSON.parse(seed);
 }catch{throw error(400,'Invalid compilation manifest.')}
 if(!m||!validPath(m.main)||!/\.tex$/i.test(m.main)||!Array.isArray(m.names)||!m.names.length||
    m.names.length>maxFiles||!m.names.includes(m.main)||m.names.length!==new Set(m.names).size||
    m.names.some(p=>!validPath(p)||p.split('/').includes('__proof_build'))||form.getAll('manifest').length!==1||
    form.getAll('aux').length!==1||!aux||Array.isArray(aux)||typeof aux!=='object')throw error(400,'Invalid compilation manifest.');
 const basename=posix.basename(m.main).replace(/\.tex$/i,'');
 const stem=/^[A-Za-z0-9_-]{1,90}$/.test(basename)?basename:'paper';
 const seeds=Object.entries(aux);
 if(seeds.length>256||seeds.some(([key,value])=>!auxPath(key)||typeof value!=='string'||value.includes('\0')))
  throw error(400,'Invalid auxiliary files.');
 let total=0;
 for(let i=0;i<m.names.length;i++){
  const name=m.names[i],file=form.get('file'+i);
  if(!(file instanceof File)||form.getAll('file'+i).length!==1||file.size>24*MiB)throw error(400,'Invalid file or individual file size limit exceeded.');
  total+=file.size;if(total>maxInput)throw error(413,'Project exceeds the compilation size limit.');
  const path=join(src,name);
  await mkdir(posix.dirname(path),{recursive:true,mode:0o700});
  await writeFile(path,new Uint8Array(await file.arrayBuffer()),{flag:'wx',mode:0o600});
 }
 for(const [key,text] of seeds){
  const path=join(out,key.startsWith('@/')?key.slice(2):stem+key);
  await mkdir(posix.dirname(path),{recursive:true,mode:0o700});
  await writeFile(path,text,{flag:'wx',mode:0o600});
 }
 // \include writes a nested .aux; TeX requires that output directory first.
 for(const p of m.names){
  if(p.includes('/'))await mkdir(join(out,posix.dirname(p)),{recursive:true,mode:0o700});
 }
 return {main:m.main,stem,auxUsed:seeds.length,aux};
}
async function snapshot(root,stem){
 const files=Object.create(null);
 let bytes=0,count=0;
 for(const e of await readdir(root,{recursive:true,withFileTypes:true})){
  if(!e.isFile())continue;
  const p=join(e.parentPath,e.name),rel=p.slice(root.length+1);
  const key=!rel.includes('/')&&e.name.startsWith(stem)&&auxSuffix.test(e.name.slice(stem.length))?e.name.slice(stem.length):
   rel.includes('/')&&/\.aux$/i.test(rel)?'@/'+rel:null;
  if(!key||!auxPath(key))continue;
  const input=await fromDisk(p,auxCap-bytes);
  if(!input||++count>256)return {};
  bytes+=input.byteLength;
  const text=input.toString('utf8');if(text.includes('\0'))return {};
  files[key]=text;
 }
 return Buffer.byteLength(JSON.stringify(files))<=auxCap?files:{};
}
async function compile(form,runtime,engineEnv){
 const home=await mkdtemp(join(tmpdir(),'proof-tex-')),src=join(home,'project'),out=join(src,'__proof_build');
 const t=performance.now(),deadline=Date.now()+56_000;
 try{
  await mkdir(out,{recursive:true,mode:0o700});
  const {main,stem,auxUsed,aux}=await materialize(form,src,out);
  const mainDir=posix.dirname(main),refs=mainDir==='.'?'.:':'.:./'+mainDir+':';
  const env={...engineEnv,HOME:home,TMPDIR:home,TEXMFVAR:join(home,'texmf-var'),TEXMFCONFIG:join(home,'texmf-config'),
   TEXINPUTS:refs,BIBINPUTS:refs,BSTINPUTS:refs,openin_any:'p',openout_any:'p',shell_escape:'f'};
  const logFile=join(out,stem+'.log'),outArg='__proof_build/'+stem;
  let lastBib=aux['.bbl']?bibSignature(aux):null,log='',passes=0,bibRuns=0,previous=aux,current={};
  const cmd=(exe,args)=>run(exe,args,{cwd:src,env,timeout:Math.max(1,Math.min(30_000,deadline-Date.now())),killSignal:'SIGKILL',maxBuffer:640*1024});
  function brief(lines){return safely(lines.split(/\r?\n/).filter(x=>/error|^!|not found|:^|\.tex:\d+:/i.test(x)).slice(0,5).join('\n')||lines.trim().split(/\r?\n/).slice(-5).join('\n'),720)}
  for(let i=0;i<5;i++){
   let result;
   try{result=await cmd('pdflatex',['-no-shell-escape','-halt-on-error','-interaction=nonstopmode','-file-line-error',
     '-output-directory=__proof_build','-jobname='+stem,'./'+main]);}
   catch(e){
    if(e.killed||Date.now()>=deadline)throw error(422,'pdfLaTeX timed out.');
    const message=brief(String(e.stdout??'')+'\n'+String(e.stderr??''));
    throw error(422,'pdfLaTeX produced no proof.'+(message?'\n'+message:''));
   }
   passes++;
   const rawLog=await fromDisk(logFile,640*1024);
   log=rawLog?.toString('utf8')??safely(result.stdout,640*1024);
   current=await snapshot(out,stem);
   if(await fromDisk(join(out,stem+'.bcf'),64*1024))throw error(422,'This manuscript requires Biber. This installation supports only pdfLaTeX and BibTeX.');
   const rootAux=current['.aux']??'';
   const b=bibSignature(current);
   if(/^\\bibdata\{/m.test(rootAux)&&lastBib!==b){
    if(bibRuns>=2||i>=4)throw error(422,'BibTeX references did not stabilize within the pass limit.');
    try{await cmd('bibtex',[outArg])}
    catch(e){
     const message=brief(String(e.stdout??'')+'\n'+String(e.stderr??''));
     throw error(422,'BibTeX failed.'+(message?'\n'+message:''));
    }
    bibRuns++;lastBib=b;previous=await snapshot(out,stem);continue;
   }
   if(signature(previous)===signature(current)||!Object.keys(current).length)break;
   previous=current;
  }
  const pdf=await fromDisk(join(out,stem+'.pdf'),24*MiB);
  if(!pdf||pdf.subarray(0,5).toString()!=='%PDF-')throw error(422,'The compiler produced no usable PDF or the PDF exceeds 24 MiB.');
  return {bytes:pdf.toString('base64'),runtime,files:current,log:safely(log,640*1024),seconds:(performance.now()-t)/1000,passes,bibRuns,auxUsed};
 }finally{await rm(home,{recursive:true,force:true})}
}

export async function startTexService({bind='127.0.0.1',port=8091,testEnvironment=null}={}){
 const engineEnv={...localCommandEnv};
 // Only programmatic local integration tests can supply a staged format tree.
 for(const k of ['TEXMF','TEXMFDBS','TEXFORMATS'])if(testEnvironment?.[k])engineEnv[k]=testEnvironment[k];
 const runtime=await compilerVersion(engineEnv);
 let active=false;
 const server=createServer({requestTimeout:120_000,headersTimeout:15_000,maxHeaderSize:16*1024},async(req,res)=>{
  async function route(){
   if(req.url==='/runtime'&&req.method==='GET')return json({runtime});
   if(req.url!=='/compile'||req.method!=='POST')return json({error:'Compilation endpoint not found.'},404);
   const bad=limit(req,compileBodyCap);if(bad)return bad;
   if(active)return json({error:'Another compilation is running. Try again later.'},429);
   active=true;
   try{
    let form;
    try{form=await asRequest(req,'http://tex/compile').formData()}
    catch{throw error(400,'Could not read compilation files.')}
    return json(await compile(form,runtime,engineEnv));
   }finally{active=false;}
  }
  try{await sendResponse(res,await route())}
  catch(e){
   if(!res.headersSent)await sendResponse(res,json({error:e.status?e.message:'The TeX service did not finish compiling.'},e.status??500)).catch(()=>{});
   else res.destroy();
  }
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,bind,ok)});
 return {server,close:()=>new Promise((ok,fail)=>server.close(e=>e?fail(e):ok()))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const s=await startTexService({bind:process.env.PROOF_TEX_BIND??'127.0.0.1',port:Number(process.env.PORT??8091)});
 console.log('Isolated TeX service is listening.');
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>s.close().catch(()=>{process.exitCode=1}));
}

