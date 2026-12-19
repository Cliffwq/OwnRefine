// Scope an auxiliary snapshot to an exact engine release and compatible inputs.
// The proof and its companion are kept together by the owner-only API, not here.
const enc=new TextEncoder();
const rootAux=/^(?:\.(?:aux|toc|lof|lot|out|nav|snm|bbl)|-blx\.bib)$/i;
const binaryGraphic=/\.(?:pdf|png|jpe?g|mps|jb2|jbig2|eps)$/i;
const digest=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');

export function compileRuntime(value){
 if(!/^tl\d{4}-[a-f0-9]{16}$/.test(value?.releaseId??'')||!/^\d+\.\d+\.\d+$/.test(value?.engineVersion??''))return null;
 return 'siglum-'+value.engineVersion+'-'+value.releaseId;
}
export async function compileInputs(preamble,files,main){
 if(!preamble)return null;
 // A plain edit in the main document can be incremental. Changing a nested
 // source, class, bibliography, etc. starts clean; graphics can be re-laid out
 // by TeX itself. Always supply the full current project to TeX regardless.
 const paths=Object.keys(files).filter(p=>p!==main&&!binaryGraphic.test(p)).sort();
 const dependencies=await Promise.all(paths.map(async p=>[p,await digest(files[p])]));
 return digest(enc.encode(JSON.stringify([preamble,dependencies])));
}
function isAuxPath(p){
 if(rootAux.test(p))return true;
 if(!p.startsWith('@/'))return false;
 const plain=p.slice(2);
 return plain.length<=400&&plain.normalize('NFC')===plain&&!plain.startsWith('@')&&/\.aux$/i.test(plain)&&
  !/^(?:texlive(?:[-_]?\d+)?|dev|sys|proc|tmp|usr|etc)(?:\/|$)/i.test(plain)&&
  plain.split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[\x00-\x1f\x7f\\:#?%]/.test(s));
}
export function proofCompileState(candidate,identity){
 if(!identity||candidate?.engine!==identity.engine||candidate?.runtime!==identity.runtime||candidate?.preamble!==identity.preamble||
  !candidate.files||typeof candidate.files!=='object'||Array.isArray(candidate.files))return null;
 const entries=Object.entries(candidate.files).filter(([k,v])=>isAuxPath(k)&&typeof v==='string'&&!v.includes('\x00'));
 if(!entries.length||entries.length>256)return null;
 const state={...identity,files:Object.fromEntries(entries)};
 return enc.encode(JSON.stringify(state)).byteLength<=550*1024?state:null;
}
export function sameAuxiliaryState(a,b){
 if(!a||!b)return false;
 const previous=Object.entries(a.files),next=b.files;
 return previous.length===Object.keys(next).length&&previous.every(([k,v])=>next[k]===v);
}
