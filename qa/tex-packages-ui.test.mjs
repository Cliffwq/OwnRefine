import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture} from './fixture-db.mjs';
test('real browser: preseeded color/table packages and persistent cold/warm package loading',{timeout:180000},async t=>{
 const runtime=process.env.OWNREFINE_RUNTIME;
 if(!runtime){t.skip('Set OWNREFINE_RUNTIME to the staged runtime');return}
 const {default:puppeteer}=await import('puppeteer-core');
 const {default:worker}=await import('../dist/server/index.js');
 const f=await fixture(t,{worker,runtime,browserOwner:true});
 const browser=await puppeteer.launch({executablePath:process.env.OWNREFINE_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,
  args:['--disable-extensions','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--proxy-server=127.0.0.1:1','--proxy-bypass-list=127.0.0.1']});
 t.after(()=>browser.close());
 const source=String.raw`\documentclass{article}
\usepackage{xcolor,booktabs,caption}
\usepackage{ulem}
\begin{document}
\textcolor{blue}{Color!} \uline{underline}.
\begin{table}\caption{Test}\begin{tabular}{l}\toprule A\\\bottomrule\end{tabular}\end{table}
\end{document}`;
 const times=[];
 for(const tag of ['cold','warm']){
  const context=await browser.createBrowserContext(),page=await context.newPage();
  await page.goto(f.origin);
  const r=await page.evaluate(async source=>{
   const {runTex}=await import('/tex-engine.mjs');
   const start=performance.now();
   const r=await runTex({'main.tex':new TextEncoder().encode(source)},'main.tex',null);
   return {duration:performance.now()-start,bytes:r.pdf.byteLength,logs:r.engineLogs,engine:r.runtime};
  },source);
  assert.ok(r.bytes>1000);assert.match(r.engine,/packages-v1$/);
  times.push({tag,ms:Math.round(r.duration),bytes:r.bytes,logs:r.logs.filter(x=>/Pre-fetch|CTAN|TEXLIVE/.test(x)).slice(-20)});
  await context.close();
 }
 // Compare independent browser contexts: the second can use the same R2 cache.
 const stored=[...f.store.keys()].filter(x=>x.includes('/package-cache/'));
 assert.ok(stored.some(x=>x.endsWith('/ulem.xz')),JSON.stringify(stored));
 const putCount=f.events.filter(x=>x[0]==='put'&&x[1].endsWith('/ulem.xz')).length;
 assert.equal(putCount,1);
 console.log('package compile timing',JSON.stringify(times),'pinned',stored.map(k=>[k,createHash('sha256').update(Buffer.from(f.store.get(k))).digest('hex')]));
});
