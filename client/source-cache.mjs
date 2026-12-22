// Open-document memory only. A new project, file version, or browser context
// cannot inherit a different set of source bytes.
export function createSourceCache(maxBytes=80*1024*1024,maxEntries=200){
 const files=new Map(), loading=new Map();let used=0;
 const key=(project,{path,etag})=>JSON.stringify([project,path,etag]);
 async function get(project,file,load){
  // The transport validates this exact ETag before bytes reach the cache.
  if(!file.etag)return load();
  const k=key(project,file),previous=files.get(k);
  if(previous){files.delete(k);files.set(k,previous);return previous;}
  if(loading.has(k))return loading.get(k);
  const job=(async()=>{
   const bytes=await load();
   if(Number.isSafeInteger(bytes?.byteLength)&&bytes.byteLength<=maxBytes&&maxEntries>0){
    while(files.size&&(files.size>=maxEntries||used+bytes.byteLength>maxBytes)){
     const first=files.keys().next().value;
     used-=files.get(first).byteLength;files.delete(first);
    }
    files.set(k,bytes);used+=bytes.byteLength;
   }
   return bytes;
  })();
  loading.set(k,job);
  try{return await job;}finally{if(loading.get(k)===job)loading.delete(k);}
 }
 return {get};
}
