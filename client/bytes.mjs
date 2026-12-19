export function encodeFileKey(s){
 const raw=String.fromCharCode(...new TextEncoder().encode(s));
 return btoa(raw).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function fromBase64(bytes){
 if(typeof bytes!=='string')throw Error('Invalid byte format');
 if(Uint8Array.fromBase64)return Uint8Array.fromBase64(bytes);
 const raw=atob(bytes),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
 return out;
}
export async function decodeEnvelope(r,expectedVersion){
 if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw Error('The byte transfer service is unavailable.');
 const {bytes,version}=await r.json();
 if(expectedVersion!==undefined&&version!==expectedVersion){const e=Error('Files changed while compiling. Retry with the latest version.');e.status=409;throw e}
 return fromBase64(bytes);
}
