// Only PDF Link annotations participate. Do not execute document actions or
// use unsafeUrl (which PDF.js provides for diagnostics, not navigation).
export function externalPdfUrl(value){
 if(typeof value!=='string')return null;
 try{
  const url=new URL(value);
  return ['https:','http:','mailto:'].includes(url.protocol)?url.href:null;
 }catch{return null}
}
export function pdfLinkHotspots(annotations,viewport){
 const result=[];
 for(const a of annotations){
  if(a.subtype!=='Link'||!Array.isArray(a.rect)||a.rect.length!==4||!a.rect.every(Number.isFinite))continue;
  const url=externalPdfUrl(a.url);
  const dest=typeof a.dest==='string'&&a.dest||Array.isArray(a.dest)&&a.dest.length>=2&&a.dest||null;
  if(!url&&!dest)continue;
  const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(a.rect);
  const l=Math.max(0,Math.min(x1,x2)),t=Math.max(0,Math.min(y1,y2));
  const r=Math.min(viewport.width,Math.max(x1,x2)),b=Math.min(viewport.height,Math.max(y1,y2));
  if(!(r>l&&b>t))continue;
  result.push({url,dest,rect:[l/viewport.width,t/viewport.height,(r-l)/viewport.width,(b-t)/viewport.height]});
 }
 return result;
}
// Resolve both named and explicit destinations against the PDF being viewed.
// Respect its page rotation/crop box; keep the reader's chosen zoom.
export async function resolvePdfDestination(doc,dest){
 try{
  const d=typeof dest==='string'?await doc.getDestination(dest):dest;
  if(!Array.isArray(d)||d.length<2)return null;
  const i=Number.isInteger(d[0])?d[0]:await doc.getPageIndex(d[0]);
  if(!Number.isInteger(i)||i<0||i>=doc.numPages)return null;
  const page=await doc.getPage(i+1),v=page.getViewport({scale:1});
  const [left,bottom,right,top]=page.view;
  const type=d[1]?.name;
  let x=left,y=top, horizontal=false;
  if(type==='XYZ'){
   if(Number.isFinite(d[2])){x=d[2];horizontal=true}
   if(Number.isFinite(d[3]))y=d[3];
  }else if(type==='FitH'||type==='FitBH'){
   if(Number.isFinite(d[2]))y=d[2];
  }else if(type==='FitV'||type==='FitBV'){
   if(Number.isFinite(d[2])){x=d[2];horizontal=true}
  }else if(type==='FitR'){
   if(!d.slice(2,6).every(Number.isFinite)||d.length!==6)return null;
   const [a,b,c,e]=v.convertToViewportRectangle(d.slice(2,6));
   return {page:i+1,x:Math.max(0,Math.min(v.width,a,c)),y:Math.max(0,Math.min(v.height,b,e))};
  }else if(type==='Fit'||type==='FitB'){
   return {page:i+1,x:null,y:0};
  }else return null;
  const [vx,vy]=v.convertToViewportPoint(x,y);
  return {page:i+1,x:horizontal?Math.max(0,Math.min(v.width,vx)):null,y:Math.max(0,Math.min(v.height,vy))};
 }catch{return null}
}
