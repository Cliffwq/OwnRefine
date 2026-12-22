const protections={
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Cross-Origin-Resource-Policy':'same-origin',
 'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data: blob:; connect-src 'self' https://packages.siglum.org; form-action 'self'; base-uri 'none'; frame-ancestors 'self' https://chatgpt.com; object-src 'none'",
};
const enginePolicy="default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; connect-src 'self' https://packages.siglum.org; worker-src 'self' blob:; base-uri 'none'; object-src 'none'";
export default {async fetch(request,env,ctx){
 const u=new URL(request.url),p=u.pathname;
 if(p==='/mcp')return handleReviewMcp(request,env,ctx,!!owner(request,env),MCP_ICON);
 if(p.startsWith('/api/'))return handleApi(request,env,ctx);
 if(p.startsWith('/internal/'))return handleService(request,env,ctx);
 if(p.startsWith('/engine/')){
  const r=await handleEngineAsset(request,env),h=new Headers(r.headers);
  h.set('Content-Security-Policy',enginePolicy);h.set('X-Content-Type-Options','nosniff');h.set('Cross-Origin-Resource-Policy','same-origin');
  return new Response(r.body,{status:r.status,headers:h})
 }
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:protections});
 const data=ASSETS[p==='/'?'/index.html':p];
 if(!data)return new Response('Not found',{status:404,headers:protections});
 const [mime,b64]=data,h=new Headers(protections);
 h.set('Content-Type',mime);
 if(p.startsWith('/vendor/'))h.set('Cache-Control','private, max-age=86400');
 const body=request.method==='HEAD'?null:new Blob([(Uint8Array.fromBase64?Uint8Array.fromBase64(b64):Uint8Array.from(atob(b64),c=>c.charCodeAt(0)))]).stream().pipeThrough(new DecompressionStream('gzip'));
 return new Response(body,{status:200,headers:h});
}};
