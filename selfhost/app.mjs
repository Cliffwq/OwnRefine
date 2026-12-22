import { createServer } from 'node:http';
import { createHash,timingSafeEqual } from 'node:crypto';
import { readFileSync,existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openData } from './data.mjs';
import { MiB,compileBodyCap,json,limit,asRequest,sendResponse,sameOrigin } from './http.mjs';

const workerSource=new URL('../dist-selfhost/server/index.js',import.meta.url);
const identity='owner@selfhost.invalid';
const hash=v=>createHash('sha256').update(v).digest();
const localHosts=new Set(['localhost','127.0.0.1','[::1]']);
const unauthorized=()=>json({error:'Sign in as the site owner.'},401,{'WWW-Authenticate':'Basic realm="OwnRefine", charset="UTF-8"','Connection':'close'});
export async function startApp({origin,username,password,dataDir,texUrl,bind='127.0.0.1',port=8090}){
 const publicUrl=new URL(origin);
 if(!(publicUrl.protocol==='https:'||publicUrl.protocol==='http:'&&localHosts.has(publicUrl.hostname))||
    publicUrl.pathname!=='/'||publicUrl.username||publicUrl.password||publicUrl.search||publicUrl.hash)
  throw Error('PROOF_ORIGIN must be an HTTPS origin, or an HTTP loopback origin.');
 if(!/^[A-Za-z0-9._-]{1,40}$/.test(username??'')||/[\r\n]/.test(password??'')||
    Buffer.byteLength(password??'')<24||Buffer.byteLength(password??'')>256)
  throw Error('Configure a valid owner username and high-entropy password (24–256 bytes).');
 const tex=texUrl?new URL(texUrl):null;
 if(tex&&(tex.protocol!=='http:'||tex.username||tex.password||tex.pathname!=='/'||tex.search||tex.hash))
  throw Error('PROOF_TEX_URL must point to the dedicated internal HTTP TeX service.');
 const {default:worker}=await import(workerSource.href);
 const expected=hash(Buffer.from(username+':'+password));
 const data=openData(dataDir);
 const pending=new Set();
 const ctx={waitUntil(p){pending.add(p);p.finally(()=>pending.delete(p)).catch(()=>{})}};
 function authenticated(req){
  const a=req.headers.authorization;
  if(typeof a!=='string'||a.length>550||!/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(a))return false;
  return timingSafeEqual(expected,hash(Buffer.from(a.slice(6),'base64')));
 }
 async function route(req){
  if(!authenticated(req))return unauthorized();
  // Do not trust an incoming forwarded host, Origin, or Sites identity header.
  if(req.headers.host!==publicUrl.host||!req.url?.startsWith('/'))return json({error:'The host does not match the configured site domain.'},421);
  const url=new URL(req.url,publicUrl);
  if(url.origin!==publicUrl.origin)return json({error:'Invalid site request.'},400);
  const method=req.method,path=url.pathname;
  if(path==='/mcp'||path.startsWith('/internal/'))return json({error:'This endpoint is only available on ChatGPT Sites.'},404);
  const headers=new Headers(req.headers);
  headers.delete('authorization');headers.delete('cookie');
  headers.set('oai-authenticated-user-id','local-owner');headers.set('oai-authenticated-user-email',identity);
  const mutation=!['GET','HEAD'].includes(method);
  if(mutation&&(path==='/engine/compile'||req.headers['content-length']!==undefined||req.headers['transfer-encoding'])){
   const checked=limit(req,path==='/engine/compile'?compileBodyCap:37*MiB);
   if(checked)return checked;
  }
  const request=asRequest(req,url,headers);
  if(path.startsWith('/engine/')){
   if(!tex)return json({error:'The self-hosted TeX service is not configured.'},503);
   const manifest=path==='/engine/runtime.json'&&method==='GET', compile=path==='/engine/compile'&&method==='POST';
   if(!manifest&&!compile)return json({error:'Compilation endpoint not found.'},404);
   if(compile&&!sameOrigin(request,publicUrl.origin))return json({error:'Invalid origin for compilation request.'},403);
   try{
    const init={method,signal:AbortSignal.timeout(130_000),redirect:'error'};
    if(compile){
     init.headers={'content-type':request.headers.get('content-type'),'content-length':request.headers.get('content-length')};
     init.body=request.body;init.duplex='half';
    }
    const upstream=await fetch(new URL(manifest?'/runtime':'/compile',tex),init);
    return new Response(upstream.body,{status:upstream.status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
   }catch{return json({error:'The TeX service is unavailable or compilation timed out.'},503)}
  }
  const r=await worker.fetch(request,{DB:data.DB,BUCKET:data.BUCKET,OWNER_EMAIL:identity,SELF_HOST_TEX:!!tex},ctx);
  const h=new Headers(r.headers);
  h.set('X-Frame-Options','DENY');
  const csp=h.get('Content-Security-Policy');
  if(csp)h.set('Content-Security-Policy',csp.replace(/frame-ancestors[^;]*/g,"frame-ancestors 'none'"));
  if(publicUrl.protocol==='https:')h.set('Strict-Transport-Security','max-age=86400');
  return new Response(r.body,{status:r.status,headers:h});
 }
 const server=createServer({requestTimeout:120_000,headersTimeout:15_000,maxHeaderSize:16*1024},async(req,res)=>{
  try{await sendResponse(res,await route(req))}
  catch{
   if(!res.headersSent)await sendResponse(res,json({error:'The request failed. Try again later.'},500)).catch(()=>{});
   else res.destroy();
  }
 });
 try{await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,bind,ok)})}
 catch(e){data.close();throw e}
 if(port===0&&publicUrl.port==='0')publicUrl.port=String(server.address().port);
 return {server,async close(){await new Promise((ok,fail)=>server.close(e=>e?fail(e):ok()));await Promise.allSettled([...pending]);data.close()}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const passwordFile=process.env.PROOF_PASSWORD_FILE;
 if(!passwordFile)throw Error('Set PROOF_PASSWORD_FILE to the mounted owner secret.');
 const app=await startApp({origin:process.env.PROOF_ORIGIN??'http://127.0.0.1:8090',username:process.env.PROOF_USER??'owner',
  password:readFileSync(passwordFile,'utf8').replace(/\r?\n$/,''),dataDir:process.env.PROOF_DATA??(existsSync('/var/lib/paper-proof/proof.sqlite3')&&!existsSync('/var/lib/ownrefine/proof.sqlite3')?'/var/lib/paper-proof':'/var/lib/ownrefine'),
  texUrl:process.env.PROOF_TEX_URL,bind:process.env.PROOF_BIND??'127.0.0.1',port:Number(process.env.PORT??8090)});
 console.log('OwnRefine is listening.');
 for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>app.close().catch(()=>{process.exitCode=1}));
}

