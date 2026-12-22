/** TeX binary I/O uses a neutral JSON route, not a browser download. This also
 * covers worker-internal fetches that Windows download-manager hooks can see. */
(()=>{
 const guarded=globalThis.__proofEngineWire;
 if(guarded)return;
 globalThis.__proofEngineWire=true;
 const fetchRaw=globalThis.fetch.bind(globalThis);
 const unpack=s=>{
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s);
  const raw=atob(s),out=new Uint8Array(raw.length);for(let j=0;j<raw.length;j++)out[j]=raw.charCodeAt(j);return out;
 };
 globalThis.fetch=async(input,init={})=>{
  const u=new URL(input instanceof Request?input.url:String(input),globalThis.location.href);
  // Siglum's XZ decoder embeds its own small WASM as a data URL. Decode
  // those bytes locally without relaxing the site's connect-src policy.
  const wasmData='data:application/wasm;base64,';
  if(u.href.startsWith(wasmData)&&u.href.length<256*1024){
   return new Response(unpack(u.href.slice(wasmData.length)),{headers:{'Content-Type':'application/wasm'}});
  }
  if(u.origin===globalThis.location.origin&&/^\/engine\/packages\/api\/texlive\/[a-zA-Z0-9._+-]+$/.test(u.pathname)){
   let r=await fetchRaw(input,{...init,credentials:'same-origin',cache:'default'});
   // Only the public package name and frozen TeX Live year cross origins.
   // No source, session credentials, or referrer are sent. Cache the first
   // successful archive in the owner's same-origin R2 namespace.
   if(r.status===502&&(!init.method||init.method==='GET')){
    try{
     const name=u.pathname.split('/').pop(),url='https://packages.siglum.org/api/texlive/'+encodeURIComponent(name)+'?tlYear=2026';
     const response=await fetchRaw(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:init.signal});
     if(response.ok&&Number(response.headers.get('Content-Length'))<=8*1024*1024){
      const archive=new Uint8Array(await response.arrayBuffer());
      if(archive.length<=8*1024*1024&&[253,55,122,88,90,0].every((v,i)=>archive[i]===v)){
       const saved=await fetchRaw(u.href,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-xz'},body:archive,signal:init.signal});
       if(saved.ok)r=saved;
      }
     }
    }catch(e){console.warn('TeX package download failed: '+String(e?.message??e))}
   }
   if(!r.ok)return r;
   const data=await r.json();
   return new Response(unpack(data.bytes),{status:200,headers:{'Content-Type':'application/x-xz'}});
  }
  if(u.origin!==globalThis.location.origin||!u.pathname.startsWith('/engine/')||!/\.(?:wasm|bundle|data(?:\.gz)?|raw)$/i.test(u.pathname))return fetchRaw(input,init);
  const key=decodeURIComponent(u.pathname.slice('/engine/'.length));
  const enc=btoa(String.fromCharCode(...new TextEncoder().encode(key))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const r=await fetchRaw('/engine/bytes?key='+enc,{cache:'default',credentials:'same-origin',signal:init.signal||input?.signal});
  if(!r.ok)return new Response(null,{status:r.status});
  const data=await r.json(),headers={'Content-Type':u.pathname.endsWith('.wasm')?'application/wasm':'application/octet-stream'};
  return new Response(unpack(data.bytes),{status:200,headers});
 };
})();
