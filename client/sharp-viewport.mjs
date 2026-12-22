// Keep the existing fit-height/layout canvas; sharpen only what the browser can see.
// Coordinates and tile bounds are in layout/CSS pixels, backing pixels are separate.
const TILE=768, MAX_DENSITY=16, MAX_PIXELS=7600000, MAX_IN_FLIGHT=1, STABLE_MS=110;
const cap=(n,a,b)=>Math.max(a,Math.min(n,b));
const crop=(a,b)=>({left:Math.max(a.left,b.left),top:Math.max(a.top,b.top),right:Math.min(a.right,b.right),bottom:Math.min(a.bottom,b.bottom)});
const nonempty=r=>r.right-r.left>0&&r.bottom-r.top>0;
function ratio(win){
 return Math.ceil(4*cap((win.devicePixelRatio||1)*(win.visualViewport?.scale||1),1.9,MAX_DENSITY))/4;
}
function visible(win,stage){
 const v=win.visualViewport,r=stage.getBoundingClientRect();
 const left=v?.offsetLeft||0,top=v?.offsetTop||0;
 return crop({left,top,right:left+(v?.width||win.innerWidth),bottom:top+(v?.height||win.innerHeight)},
  {left:r.left+stage.clientLeft,top:r.top+stage.clientTop,right:r.left+stage.clientLeft+stage.clientWidth,bottom:r.top+stage.clientTop+stage.clientHeight});
}
export function createSharpViewport(stage,getPages,win=window){
 const kept=new Map();
 let frame=0, timer=0, inflight=0, last=ratio(win), pending=[];

 const release=c=>{c.remove();c.width=0;c.height=0};
 function drop(record){
  kept.delete(record.key);
  record.canvas.remove();
  if(record.task)record.task.cancel();
  else release(record.canvas);
 }
 function releasePage(page){
  for(const record of kept.values())if(record.page===page)drop(record);
  pending=pending.filter(item=>item.page!==page);
 }
 function request(){
  const d=ratio(win);
  if(d!==last){
   last=d; win.clearTimeout(timer);
   timer=win.setTimeout(()=>{timer=0;queue();},STABLE_MS);
   return;
  }
  if(!timer)queue();
 }
 function queue(){
  if(!frame)frame=win.requestAnimationFrame(()=>{frame=0;reconcile()});
 }
 function plan(){
  const out=[], visibleRect=visible(win,stage), density=last;
  if(!nonempty(visibleRect)||win.document.hidden)return out;
  const cx=(visibleRect.right+visibleRect.left)/2,cy=(visibleRect.bottom+visibleRect.top)/2, step=TILE/density;
  for(const page of getPages()){
   if(!page.done||!page.page||density<=page.baseDensity*1.10)continue;
   const rect=page.el.getBoundingClientRect(), clip=crop(rect,visibleRect);
   if(!nonempty(clip))continue;
   const viewport=page.page.getViewport({scale:page.scale});
   const minX=Math.floor((clip.left-rect.left)/step),maxX=Math.ceil((clip.right-rect.left)/step);
   const minY=Math.floor((clip.top-rect.top)/step),maxY=Math.ceil((clip.bottom-rect.top)/step);
   for(let j=minY;j<maxY;j++)for(let i=minX;i<maxX;i++){
    const x=Math.floor(i*step),y=Math.floor(j*step);
    const w=Math.min(viewport.width,Math.ceil((i+1)*step)+1)-x,h=Math.min(viewport.height,Math.ceil((j+1)*step)+1)-y;
    if(w<=0||h<=0)continue;
    const pw=Math.ceil(w*density),ph=Math.ceil(h*density);
    const dist=(rect.left+x+w/2-cx)**2+(rect.top+y+h/2-cy)**2;
    out.push({key:[page.num,page.key,density,i,j].join(':'),page,viewport,density,x,y,w,h,pw,ph,dist});
   }
  }
  out.sort((a,b)=>a.dist-b.dist);
  let pixels=0;
  return out.filter(k=>{const n=k.pw*k.ph;if(pixels+n>MAX_PIXELS)return false;pixels+=n;return true});
 }
 function reconcile(){
  if(timer)return;
  const wanted=plan(),keys=new Set(wanted.map(x=>x.key));
  for(const item of kept.values())if(!keys.has(item.key))drop(item);
  pending=wanted.filter(x=>!kept.has(x.key));
  pump();
 }
 async function paint(item){
  const {key,page,viewport,density,x,y,w,h,pw,ph}=item;
  const canvas=win.document.createElement('canvas');
  const record={key,page,canvas,task:null};kept.set(key,record);
  inflight++;
  try{
   canvas.className='sharp-tile';canvas.setAttribute('aria-hidden','true');
   canvas.width=pw;canvas.height=ph;canvas.dataset.density=density;
   Object.assign(canvas.style,{inset:'auto',left:x+'px',top:y+'px',width:w+'px',height:h+'px',pointerEvents:'none'});
   const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('No 2D canvas for sharp tile');
   const sx=pw/w,sy=ph/h;
   record.task=page.page.render({canvasContext:ctx,viewport,transform:[sx,0,0,sy,-x*sx,-y*sy],background:'#fff'});
   await record.task.promise;
   if(kept.get(key)===record&&page.done)page.el.append(canvas);
  }catch(e){
   if(kept.get(key)===record&&!/cancel|abort/i.test(String(e)))console.warn('PDF sharp tile:',e);
   // Leave a failed key until scrolling/resizing changes the wanted set, rather
   // than spinning on a low-memory canvas. The normal page stays available.
  }finally{
   record.task=null;inflight--;
   if(!canvas.isConnected)release(canvas);
   pump();
  }
 }
 function pump(){
  if(timer||frame)return;
  while(inflight<MAX_IN_FLIGHT&&pending.length){
   const job=pending.shift();if(!kept.has(job.key)&&job.page.done)void paint(job);
  }
 }
 win.visualViewport?.addEventListener('resize',request,{passive:true});
 win.visualViewport?.addEventListener('scroll',request,{passive:true});
 win.addEventListener('resize',request,{passive:true});
 win.document.addEventListener('visibilitychange',()=>{
  if(win.document.hidden){
   pending=[];for(const record of kept.values())drop(record);
  }else request();
 });
 return {request,releasePage};
}
