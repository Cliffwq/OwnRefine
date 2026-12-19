// Restricted, fail-closed PDFTeX classic xref cleaner; transforms only known ranges.
const ascii=new TextDecoder('latin1'),enc=new TextEncoder();
const ws=c=>c!==undefined&&/[\0\t\n\f\r ]/.test(c);
const delim=c=>c===undefined||ws(c)||/[()[\]<>\/%]/.test(c);
const integer=x=>typeof x==='string'&&/^\d+$/.test(x)&&Number.isSafeInteger(+x);
const boom=m=>{throw new Error(m)};
const refKey=(n,g)=>n+':'+g;
const span=(a,b)=>({start:a,end:b});
function scanner(s){
 let i=0;
 function space(){
  while(i<s.length){if(ws(s[i]))i++;else if(s[i]==='%'){while(i<s.length&&s[i]!=='\r'&&s[i]!=='\n')i++;}else break;}
 }
 function token(){
  space();const start=i,c=s[i++];if(c===undefined){i=start;return {t:'eof',...span(start,start)};}
  if((c==='<'&&s[i]==='<')||(c==='>'&&s[i]==='>'))return {t:c+s[i++],...span(start,i)};
  if(c==='['||c===']')return {t:c,...span(start,i)};
  if(c==='/'){const p=i;while(!delim(s[i]))i++;return {t:'name',v:s.slice(p,i).replace(/#([0-9a-f]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))),...span(start,i)};}
  if(c==='('){
   let d=1;
   while(i<s.length&&d){const ch=s[i++];if(ch==='\\'){if(s[i]==='\r'&&s[i+1]==='\n')i+=2;else i++;}else if(ch==='(')d++;else if(ch===')')d--;}
   if(d)boom('Unclosed literal string');
   return {t:'str',v:s.slice(start+1,i-1),...span(start,i)};
  }
  if(c==='<'){while(i<s.length&&s[i]!=='>')i++;if(s[i++]!=='>')boom('Unclosed hex string');return {t:'hex',...span(start,i)};}
  if(delim(c))boom('Unknown object delimiter');
  while(!delim(s[i]))i++;
  return {t:'word',v:s.slice(start,i),...span(start,i)};
 }
 function value(depth=0){
  if(depth>32)boom('Nested object exceeds guard');
  const a=token();
  if(a.t==='<<'){
   const map=new Map();
   for(;;){const n=token();if(n.t==='>>')return {t:'dict',map,...span(a.start,n.end)};
    if(n.t!=='name'||map.has(n.v))boom('Unexpected dictionary key');map.set(n.v,value(depth+1));}
  }
  if(a.t==='['){
   const list=[];
   for(;;){space();if(s[i]===']')return {t:'array',list,...span(a.start,++i)};
    if(i>=s.length)boom('Unclosed array');list.push(value(depth+1));}
  }
  if(a.t==='word'&&integer(a.v)){
   const pos=i,b=token();
   if(b.t==='word'&&integer(b.v)){const c=token();if(c.t==='word'&&c.v==='R')return {t:'ref',key:refKey(+a.v,+b.v),...span(a.start,c.end)};}
   i=pos;
  }
  if(!['word','name','hex','str'].includes(a.t))boom('Unsupported value');
  return a;
 }
 return {token,value,get position(){return i}};
}
function classic(bytes){
 const tail=ascii.decode(bytes.subarray(Math.max(0,bytes.length-1024)));
 const start=/[\r\n]startxref[ \t\r\n]+(\d+)[ \t\r\n]+%%EOF[ \t\r\n]*$/.exec(tail);
 if(!start)boom('Missing classic footer');
 const x=+start[1];
 if(!Number.isSafeInteger(x)||x<8||x>=bytes.length)boom('Invalid startxref');
 const s=ascii.decode(bytes.subarray(x));
 let i=0;
 function line(){
  const from=i;
  while(i<s.length&&s[i]!=='\r'&&s[i]!=='\n')i++;
  const out=s.slice(from,i);
  if(s[i]==='\r')i++;
  if(s[i]==='\n')i++;
  return out.trim();
 }
 if(line()!=='xref')boom('Not classic xref');
 const seen=new Set(), offsets=new Map();
 for(;;){
  if(i>=s.length)boom('Missing trailer');
  const h=line();if(!h)continue;if(h==='trailer')break;
  const m=/^(\d+)\s+(\d+)$/.exec(h);if(!m)boom('Nonstandard xref subsection');
  const from=+m[1],n=+m[2];
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(n)||n<1||from+n>100000||seen.size+n>100000)boom('Invalid xref count');
  for(let q=0;q<n;q++){
   const l=/^(\d{10}) (\d{5}) ([nf])$/.exec(line());if(!l||seen.has(from+q))boom('Invalid xref record');
   seen.add(from+q);
   if(l[3]==='n'){
    const off=+l[1];if(off<8||off>=x||from+q===0)boom('Invalid object offset');
    offsets.set(refKey(from+q,+l[2]),off);
   }
  }
 }
 const ctl=scanner(s.slice(i));const t=ctl.value();
 if(t.t!=='dict'||t.map.has('Prev')||t.map.has('XRefStm')||t.map.has('Encrypt'))boom('Incremental, hybrid, or encrypted PDF');
 const sz=t.map.get('Size'), rt=t.map.get('Root');
 if(!sz||!integer(sz.v)||+sz.v!==seen.size||rt?.t!=='ref'||!offsets.has(rt.key))boom('Invalid or incomplete trailer');
 const next=ctl.token(), n=ctl.token();
 if(next.v!=='startxref'||+n.v!==x)boom('Invalid footer association');
 const ordered=[...offsets.values()].sort((a,b)=>a-b),endByOffset=new Map();
 for(let j=0;j<ordered.length;j++){if(j&&ordered[j]===ordered[j-1])boom('Overlapping xref offsets');endByOffset.set(ordered[j],ordered[j+1]??x);}
 const seenObj=new Map();
 function get(key){
  if(seenObj.has(key))return seenObj.get(key);
  const off=offsets.get(key),end=endByOffset.get(off);
  if(off===undefined||end===undefined||end-off>1048576)boom('Unknown or oversize targeted object');
  const d=scanner(ascii.decode(bytes.subarray(off,end)));
  const a=d.token(),b=d.token(),c=d.token();
  if(a.start!==0||!integer(a.v)||!integer(b.v)||refKey(+a.v,+b.v)!==key||c.v!=='obj')boom('xref identity does not match object header');
  const v=d.value();
  if(d.token().v!=='endobj'||d.token().t!=='eof')boom('Unexpected data after targeted object');
  const hit={off,v};seenObj.set(key,hit);return hit;
 }
 const root=get(rt.key).v;
 if(root.t!=='dict'||root.map.get('Type')?.v!=='Catalog'||root.map.has('Perms')||root.map.has('AcroForm'))boom('Unverified catalog, signatures, or interactive form');
 return get;
}
const knownKeys=new Set(['Type','Subtype','Rect','F','Border','Dest']);
function hasBytes(bytes,pattern){
 for(let i=0;i<=bytes.length-pattern.length;i++){
  if(bytes[i]!==pattern[0])continue;
  let j=1;while(j<pattern.length&&bytes[i+j]===pattern[j])j++;
  if(j===pattern.length)return true;
 }
 return false;
}
export function stripClassicTrace(pdf,markers,ownedPrefix){
 try{
  const bytes=pdf instanceof Uint8Array?pdf:pdf instanceof ArrayBuffer?new Uint8Array(pdf):null;
  if(!bytes||bytes.length<40||bytes.length>24*1048576||ascii.decode(bytes.subarray(0,5))!=='%PDF-')boom('Unsupported input');
  if(!Array.isArray(markers)||markers.length>10000||!/^OwnRefineFigure[0-9a-f]{32}_$/.test(ownedPrefix))boom('Malformed trace provenance');
  if(!markers.length){if(hasBytes(bytes,enc.encode(ownedPrefix)))boom('Unclaimed trace');return {pdf:bytes,removed:0};}
  const get=classic(bytes),owners=new Set(),ownDest=new Set(),byPage=new Map(),cuts=[];
  for(const {id,pageRef,dest} of markers){
   const m=/^([1-9]\d*)R(\d*)$/.exec(id);
   if(!m||!Number.isSafeInteger(+m[1])||!Number.isSafeInteger(+m[2])||typeof dest!=='string'||!dest.startsWith(ownedPrefix)||!/^[1-9]\d*$/.test(dest.slice(ownedPrefix.length))||ownDest.has(dest))boom('Unknown annotation provenance');
   if(!pageRef||!Number.isSafeInteger(pageRef.num)||pageRef.num<1||!Number.isSafeInteger(pageRef.gen)||pageRef.gen<0)boom('Missing PDF.js page ref');
   const key=refKey(+m[1],+m[2]), pageKey=refKey(pageRef.num,pageRef.gen);
   if(owners.has(key))boom('Repeated trace reference');
   owners.add(key);ownDest.add(dest);
   if(!byPage.has(pageKey))byPage.set(pageKey,new Set());
   byPage.get(pageKey).add(key);
   const {off,v}=get(key);
   if(v.t!=='dict'||[...v.map.keys()].some(k=>!knownKeys.has(k))||v.map.get('Subtype')?.t!=='name'||v.map.get('Subtype').v!=='Link'||v.map.get('F')?.t!=='word'||v.map.get('F').v!=='2'||v.map.get('Dest')?.t!=='str'||v.map.get('Dest').v!==dest)boom('Trace dictionary does not match known shape');
   const type=v.map.get('Type'), rect=v.map.get('Rect'),border=v.map.get('Border');
   if(type&&(type.t!=='name'||type.v!=='Annot')||rect?.t!=='array'||rect.list.length!==4||
      rect.list.some(t=>t.t!=='word'||!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t.v)||!Number.isFinite(+t.v))||
      border?.t!=='array'||border.list.length!==3||border.list.some(t=>t.t!=='word'||t.v!=='0'))boom('Unexpected trace annotation dictionary');
   cuts.push({a:off+v.start,b:off+v.end,null:true});
  }
  const arrays=new Set();
  for(const [pageKey,expect] of byPage){
   const {off,v}=get(pageKey);
   if(v.t!=='dict'||v.map.get('Type')?.v!=='Page')boom('Not an xref-resolved page');
   let ann=v.map.get('Annots'),base=off;
   if(ann?.t==='ref'){
    if(arrays.has(ann.key))boom('Shared annotation array');
    arrays.add(ann.key);const a=get(ann.key);ann=a.v;base=a.off;
   }
   if(ann?.t!=='array'||ann.list.some(n=>n.t!=='ref'))boom('Unsupported annotation array');
   const found=new Set();
   for(const ref of ann.list)if(owners.has(ref.key)){
    if(!expect.has(ref.key)||found.has(ref.key))boom('Annotation ownership mismatch');
    found.add(ref.key);cuts.push({a:base+ref.start,b:base+ref.end});
   }
   if(found.size!==expect.size)boom('Missing approved annotation reference');
  }
  cuts.sort((a,b)=>a.a-b.a);
  for(let i=0;i<cuts.length;i++){
   const c=cuts[i];
   if(c.a<8||c.b>bytes.length||c.b-c.a<(c.null?4:1)||i&&cuts[i-1].b>c.a)boom('Invalid edit range');
  }
  const out=Uint8Array.from(bytes);
  for(const c of cuts){out.fill(32,c.a,c.b);if(c.null)out.set([110,117,108,108],c.a);}
  if(hasBytes(out,enc.encode(ownedPrefix)))boom('Nonce remains after targeted removal');
  return {pdf:out,removed:markers.length};
 }catch(e){return {pdf:null,removed:0,reason:e.message};}
}
