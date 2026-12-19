import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp,mkdir,mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash,randomBytes,randomUUID } from 'node:crypto';
import { crc32,deflateSync } from 'node:zlib';
import { startApp } from './app.mjs';
import { startTexService } from './tex-service.mjs';

const chapter=String.raw`This paragraph is a synthetic demonstration. This is not a real manuscript.`;
const raw=String.raw`\documentclass[letterpaper]{article}
\usepackage{graphicx}
\begin{document}
\section{Synthetic proof}
\input{text/example}
\includegraphics[width=1cm]{figures/marker.png}
The bibliographic reference is \cite{fake}.
\bibliographystyle{plain}
\bibliography{sample}
\end{document}
`;
const bib='@article{fake, title={Synthetic Bibliography Marker}, author={Example, Alice}, year={2026}, journal={Test Journal}}\n';
const pngPart=(type,raw)=>{
 const a=Buffer.alloc(4),z=Buffer.alloc(4),data=Buffer.concat([Buffer.from(type),raw]);a.writeUInt32BE(raw.length);z.writeUInt32BE(crc32(data));return Buffer.concat([a,data,z]);
};
const pngHead=Buffer.alloc(13);pngHead.writeUInt32BE(2);pngHead.writeUInt32BE(1,4);pngHead[8]=8;pngHead[9]=2;
const marker=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngPart('IHDR',pngHead),
 pngPart('IDAT',deflateSync(Buffer.from([0,20,48,75,20,48,75]))),pngPart('IEND',Buffer.alloc(0))]);
const files=new Map([['main.tex',raw],['text/example.tex',chapter],['sample.bib',bib],['figures/marker.png',marker]]);
const known=view=>[...view.pages].length===1&&view.pages[0][0]===612&&view.pages[0][1]===792;
const key=x=>Buffer.from(x).toString('base64url');
const sha=x=>createHash('sha256').update(x).digest('hex');

test('owner authentication, real isolated pdfLaTeX + BibTeX, one applied batch and persistence across restart',async()=>{
 const path=await mkdtemp(join(tmpdir(),'proof-http-test-'));
 let tex,app;const pass=randomBytes(24).toString('hex'),auth='Basic '+Buffer.from('owner:'+pass).toString('base64');
 const appArgs={origin:'http://127.0.0.1:0',username:'owner',password:pass,dataDir:join(path,'data'),port:0};
 const main='main.tex',rects=[[1,.1,.2,.4,.018]];
 try{
  const fixture=process.env.PROOF_TEST_TEX_TREE;
  const testEnvironment=fixture?{TEXMF:'{'+fixture+',/etc/texmf,/usr/share/texmf,/usr/share/texlive/texmf-dist}',TEXMFDBS:fixture,TEXFORMATS:join(fixture,'web2c','pdftex')+':'}:null;
  tex=await startTexService({port:0,testEnvironment});appArgs.texUrl='http://127.0.0.1:'+tex.server.address().port;
  app=await startApp(appArgs);
  let origin='http://127.0.0.1:'+app.server.address().port;
  const call=(p,{headers={},method='GET',body}={})=>fetch(origin+p,{method,body,headers:{Authorization:auth,Origin:origin,...headers}});
  const expect=async(r,status)=>{
   r=await r;const data=await r.text();assert.equal(r.status,status,data.slice(0,1200));return data;
  };
  const get=async(p,status=200)=>JSON.parse(await expect(call(p),status));
  const send=async(p,data,status=200,method='POST')=>JSON.parse(await expect(call(p,{method,body:JSON.stringify(data),headers:{'Content-Type':'application/json'}}),status));
  for(const p of ['/','/app.mjs','/api/projects','/engine/runtime.json']){
   const response=await fetch(origin+p);assert.equal(response.status,401);assert.match(response.headers.get('www-authenticate'),/^Basic /);
  }
  assert.equal((await call('/',{headers:{Authorization:'Basic '+Buffer.from('owner:wrong').toString('base64')}})).status,401);
  assert.match(await expect(call('/'),200),/<title>OwnRefine<\/title>/);
  assert.match(await expect(call('/tex-engine.mjs'),200),/\/engine\/compile/);
  assert.match((await call('/')).headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await call('/mcp')).status,404);
  assert.equal((await call('/internal/runtime')).status,404);
  assert.equal((await get('/api/session')).canCompile,true);
  const {runtime}=await get('/engine/runtime.json');assert.match(runtime,/^native-pdftex-[a-f0-9]{24}$/);
  assert.equal((await call('/api/projects',{method:'POST',body:'{"title":"Synthetic"}',headers:{Origin:'http://unrelated.example'}})).status,403);
  const {project:{id}}=await send('/api/projects',{title:'Synthetic QA only'},201),base='/api/projects/'+id;
  let sourceVersion;
  for(const [name,body] of files){
   const r=await call(base+'/file?path='+encodeURIComponent(name),{method:'PUT',headers:{'If-None-Match':'*'},body});
   ({sourceVersion}=JSON.parse(await expect(r,200)));
  }
  await send(base,{main},200,'PATCH');
  const compile=async(map,aux={},expected=200)=>{
   const form=new FormData(),names=[...map.keys()];
   form.set('manifest',JSON.stringify({main,names})); form.set('aux',JSON.stringify(aux));
   for(const [i,n] of names.entries())form.set('file'+i,new Blob([map.get(n)]),'input');
   return JSON.parse(await expect(call('/engine/compile',{method:'POST',body:form}),expected));
  };
  async function extract(bytes,label){
   const pdf=Buffer.from(bytes,'base64'),target=join(path,label+'.pdf');await writeFile(target,pdf);
   const text=execFileSync('pdftotext',['-layout',target,'-'],{encoding:'utf8'});
   return {pdf,text};
  }
  const result=await compile(files);
  assert.equal(result.runtime,runtime);
  assert.ok(result.bibRuns>=1&&result.passes>=2);
  const {pdf,text}=await extract(result.bytes,'initial');
  assert.match(text,/Synthetic Bibliography Marker/i);
  assert.match(text,/synthetic demonstration/);
  assert.ok(result.files['.aux']&&result.files['.bbl']);
  const warm=await compile(files,result.files);
  assert.equal(warm.auxUsed,Object.keys(result.files).length);
  assert.equal(warm.bibRuns,0);
  assert.equal((await extract(warm.bytes,'warm')).text,text);
  // Load the same /tex-engine.mjs served to the browser. Check that the
  // client sends the current project sources and can consume engine output.
  const runnerDir=join(path,'browser-engine');await mkdir(runnerDir);
  for(const mod of ['tex-engine.mjs','bytes.mjs','tex-clock.mjs','compile-reuse.mjs'])
   await writeFile(join(runnerDir,mod),await expect(call('/'+mod),200));
  const runner=await import(pathToFileURL(join(runnerDir,'tex-engine.mjs')));
  const savedFetch=globalThis.fetch;
  globalThis.fetch=(p,o)=>typeof p==='string'&&p.startsWith('/')?
   savedFetch(origin+p,{...o,headers:{Authorization:auth,Origin:origin}}):savedFetch(p,o);
  try{
   await runner.prepareCompiler();
   const compiled=await runner.runTex(Object.fromEntries([...files].map(([k,v])=>[k,Buffer.from(v)])),main,{projectId:id});
   assert.ok(compiled.clock&&compiled.state&&compiled.runtime===runtime);
   assert.match((await extract(Buffer.from(compiled.pdf).toString('base64'),'browser-engine')).text,/synthetic demonstration/);
  }finally{globalThis.fetch=savedFetch}
  const bad=await compile(new Map([[main,'not a latex document']]),{},422);
  assert.match(bad.error,/pdfLaTeX/);
  const meta={path:main,sourceVersion,pages:[[612,792]],toc:[],figures:[],diff:[],textDiffSchema:4};
  const body=new FormData();body.set('meta',JSON.stringify(meta));body.set('pdf',new Blob([pdf]),'test.pdf');
  const state={runtime,engine:'pdflatex',preamble:sha(raw),files:result.files};
  body.set('state',JSON.stringify(state));
  const {proof}=JSON.parse(await expect(call(base+'/proof',{method:'POST',body}),201));
  const opened=await get(base+'/open');assert.ok(known(opened.initialProof));assert.equal(sha(Buffer.from(opened.bytes,'base64')),sha(pdf));
  assert.deepEqual(await get(base+'/proof/'+proof.id+'/state'),JSON.parse(JSON.stringify(state)));
  const noteId=randomUUID(),review=base+'/annotations';
  const {batch}=await send(review,{path:main,proof:proof.id,noteId,quote:'a synthetic demonstration',note:'Make the wording clearer',first:1,last:1,rects},201);
  assert.equal(batch.status,'draft');
  assert.equal((await get(review+'?path=main.tex')).active.notes[0].quote,'a synthetic demonstration');
  // The manual handoff UI and server share this claim/proposal/commit API.
  const claim=await send(review+'/'+batch.id+'/claim',{stamp:batch.stamp});
  const newChapter=chapter.replace('a synthetic demonstration','a revised demonstration');
  const stage=await send(review+'/'+batch.id+'/stage',{stamp:claim.batch.stamp,replacements:[
    {path:'text/example.tex',before:'a synthetic demonstration',after:'a revised demonstration',notes:[noteId]}
  ]});
  const proposal=await get(review+'/'+batch.id+'/proposal');
  const {files:plans}=proposal.plan;
  assert.equal(plans[0].sha,sha(newChapter));
  const contents=new Map(files);contents.set('text/example.tex',newChapter);
  const after=await compile(contents);
  const updated=await extract(after.bytes,'revised');
  assert.match(updated.text,/revised demonstration/);
  const finish=new FormData();
  finish.set('stamp',String(stage.batch.stamp));
  finish.set('meta',JSON.stringify({...meta,diff:[{kind:'replace',old:'a synthetic demonstration',new:'a revised demonstration',marks:[[1,72,90,150,12,6,'']]}]}));
  finish.set('hashes',JSON.stringify(plans.map(({path,sha})=>({path,sha}))));
  finish.set('pdf',new Blob([updated.pdf]),'revised.pdf');
  const committed=JSON.parse(await expect(call(review+'/'+batch.id+'/commit',{method:'POST',body:finish}),201));
  assert.equal(committed.batch.status,'applied');
  const current=(await get(base+'/open')).initialProof;
  const heads=await Promise.all([call(base+'/proof/'+current.id+'/content',{method:'HEAD'}),call(base+'/file?path=main.tex',{method:'HEAD'})]);
  assert.ok(heads.every(r=>r.ok&&r.body===null));
  assert.equal(current.annotationRevision.batch,batch.id);
  assert.equal((await get(base+'/proof/'+current.id+'/basis')).proof.id,proof.id);
  const historicFiles=await get(base+'/proof-sources?proof='+proof.id+'&key='+key('text/example.tex'));
  assert.equal(Buffer.from(historicFiles.bytes,'base64').toString(),chapter);
  const view={path:main,page:1,y:94,x:0,zoom:'fit',ts:Date.now()};
  await send(base+'/view',view,200,'PATCH');
  await app.close();app=null;
  app=await startApp(appArgs);origin='http://127.0.0.1:'+app.server.address().port;
  assert.equal((await get('/api/projects')).projects[0].title,'Synthetic QA only');
  const persisted=await get(base+'/open');
  assert.deepEqual(persisted.view,view);
  assert.equal(sha(Buffer.from(persisted.bytes,'base64')),sha(updated.pdf));
  // A backup copied while the app is stopped contains both SQLite and blobs.
  await app.close();app=null;
  const restoredData=join(path,'restored');
  await cp(appArgs.dataDir,restoredData,{recursive:true});
  app=await startApp({...appArgs,dataDir:restoredData});origin='http://127.0.0.1:'+app.server.address().port;
  assert.equal(sha(Buffer.from((await get(base+'/open')).bytes,'base64')),sha(updated.pdf));
  const archived=await get(review+'/archive?path=main.tex');
  assert.equal(archived.batches[0].notes[0].id,noteId);
  assert.equal(archived.batches[0].resultProof,current.id);
  assert.equal(Buffer.from((await get(base+'/file?key='+key('text/example.tex'))).bytes,'base64').toString(),newChapter);
 }finally{
  await app?.close();await tex?.close();await rm(path,{recursive:true,force:true});
 }
});

