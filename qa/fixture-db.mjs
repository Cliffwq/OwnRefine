import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {Readable} from 'node:stream';

export async function fixture(t,{worker:built=null,runtime=null,browserOwner=false}={}){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0000_proof.sql','0001_annotations.sql','0002_file_history.sql','0003_project_deletion.sql'])sql.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));
 const icon=readFileSync(new URL('../client/ownrefine-icon.svg',import.meta.url)).toString('base64');
 const wire='const MCP_ICON="data:image/svg+xml;base64,'+icon+'";\n'+['client/review-patch.mjs','src/annotations.mjs','src/tex-package-presets.mjs','src/api.mjs'].map(f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replace(/^import \{(?:presetTexArchive|reviseText|handleAnnotations,decodeProofState,compiledPdfShape(?:,historicalProofFiles,scheduleProofRetention,deletePrivateProject)?)\} from ['"][^'"]+['"];\r?\n/gm,'').replace(/^export (?=(?:async )?function\s)/gm,'')).join('\n')+'\n'+readFileSync(new URL('../src/entry.mjs',import.meta.url),'utf8');
 const worker=built||(await import('data:text/javascript;base64,'+Buffer.from(wire).toString('base64'))).default;
 const doRun=(s,a)=>({success:true,meta:{changes:Number(sql.prepare(s).run(...a).changes)}});
 const store=new Map(), events=[], faults={}, transactions=[], background=[];
 function runtimeRead(k){
  if(!runtime||!k.startsWith('runtime/'))return null;
  const path=join(runtime,k.slice(8));if(!existsSync(path))return null;
  const file=readFileSync(path), bin=k==='runtime/worker.js'?Buffer.concat([readFileSync(new URL('../client/engine-wire.js',import.meta.url)),Buffer.from('\n'),file]):file;
  return bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.byteLength);
 }
 const env={
  OWNER_EMAIL:'owner@example.test',PROOF_SERVICE_KEY:'non-secret-fixture-service-key',
  DB:{prepare(s){return {bind(...a){return {s,a,first:async()=>sql.prepare(s).get(...a),all:async()=>({results:sql.prepare(s).all(...a)}),run:async()=>doRun(s,a)}}}},
   async batch(ops){
    const before=faults.beforeBatch;delete faults.beforeBatch;if(before)await before();
    sql.exec('BEGIN');let result;
    try{
     result=ops.map(({s,a},i)=>{if(i===faults.dbFailIndex){delete faults.dbFailIndex;throw Error('injected batch statement failure')}return doRun(s,a)});
     sql.exec('COMMIT');
    }catch(e){sql.exec('ROLLBACK');throw e;}
    if(faults.loseAck){delete faults.loseAck;throw Error('injected batch response loss after COMMIT')}
    return result;
   }
  },
  BUCKET:{async put(k,b,options){const data=await new Response(b).arrayBuffer();if(options?.onlyIf?.etagDoesNotMatch==="*"&&store.has(k))return null;store.set(k,data);events.push(['put',k]);
     if(typeof faults.r2PutCount==='number'&&--faults.r2PutCount===0){delete faults.r2PutCount;throw Error('injected R2 failure after put')};return {size:data.byteLength}},
   async get(k){const data=store.get(k)??runtimeRead(k);return data?{size:data.byteLength,body:data}:null},
   async head(k){return this.get(k)},async list({prefix,limit=1000}){const keys=[...store.keys()].filter(k=>k.startsWith(prefix)).sort();return {objects:keys.slice(0,limit).map(key=>({key})),truncated:keys.length>limit}},
   async delete(k){if(faults.r2Delete){delete faults.r2Delete;throw Error('injected R2 delete failure')}for(const key of Array.isArray(k)?k:[k]){events.push(['delete',key]);store.delete(key)}}},
 };
 const identity={'oai-authenticated-user-email':env.OWNER_EMAIL,'oai-authenticated-user-id':'synthetic-owner'};
 const server=createServer(async(req,res)=>{
  try {
   const noBody=['GET','HEAD'].includes(req.method),headers={...req.headers};
   if(browserOwner&&headers['user-agent']?.includes('Chrome/'))Object.assign(headers,identity);
   const r=await worker.fetch(new Request(origin+req.url,{method:req.method,headers,...noBody?{}:{body:Readable.toWeb(req),duplex:'half'}}),env,{waitUntil(p){background.push(p)}});
   transactions.push({method:req.method,url:req.url,status:r.status,type:r.headers.get('content-type'),download:r.headers.get('content-disposition')});
   res.writeHead(r.status,Object.fromEntries(r.headers));if(r.body)Readable.fromWeb(r.body).pipe(res);else res.end();
  }catch(e){res.writeHead(500).end(String(e))}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 t.after(()=>{server.closeAllConnections();server.close();sql.close();});
 const req=(p,{method='GET',body,as='owner',headers={}}={})=>fetch(origin+p,{method,body,headers:{Origin:origin,...as==='owner'?identity:as==='other'?{...identity,'oai-authenticated-user-email':'other@example.test'}:as==='key'?{'X-Proof-Key':env.PROOF_SERVICE_KEY}:{},...headers}});
 const json=(p,body,extra={})=>req(p,{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'},...extra});
 const rpc=(method,params,extra={})=>json('/mcp',{jsonrpc:'2.0',id:1,method,params},extra);
 const snapshot=(p)=>({
   version:sql.prepare('SELECT sourceVersion FROM projects WHERE id=?').get(p)?.sourceVersion,
   files:sql.prepare('SELECT path,key,etag FROM files WHERE project=? ORDER BY path').all(p).map(o=>({...o,text:Buffer.from(store.get(o.key)||[]).toString()})),
   proofs:sql.prepare('SELECT id,path,sourceVersion FROM proofs WHERE project=? ORDER BY sourceVersion').all(p),
   objects:[...store.keys()].filter(k=>k.startsWith('projects/'+p+'/')).sort(),
 });
 const settle=async()=>{while(background.length)await Promise.all(background.splice(0))};
 return {sql,env,store,events,faults,origin,req,json,rpc,snapshot,transactions,settle};
}
