import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MiB=1048576;
export const compileBodyCap=104*MiB;
export const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export function json(body,status=200,headers={}){
 return Response.json(body,{status,headers:{...privateHeaders,...headers}});
}
export function asRequest(req,url,headers=new Headers(req.headers)){
 const init={method:req.method,headers};
 if(!['GET','HEAD'].includes(req.method)){init.body=Readable.toWeb(req);init.duplex='half'}
 return new Request(url,init);
}
export function limit(req,bytes){
 const n=req.headers['content-length'];
 if(n===undefined)return json({error:'A Content-Length header is required.'},411);
 if(typeof n!=='string'||!/^\d+$/.test(n)||Number(n)>bytes)return json({error:'Files exceed the total service size limit.'},413);
}
export async function sendResponse(res,r){
 res.writeHead(r.status,Object.fromEntries(r.headers));
 if(r.body)await pipeline(Readable.fromWeb(r.body),res);
 else res.end();
}
export const sameOrigin=(request,origin)=>request.headers.get('origin')===origin&&
 !['cross-site','same-site'].includes(request.headers.get('sec-fetch-site'));

