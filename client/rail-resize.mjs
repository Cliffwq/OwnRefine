const preference='ownrefine:rail-width';
const MAX_WIDTH=620, MIN_PAPER=440;
export function installRailResize(handle,workspace){
 if(!handle||!workspace)return;
 const root=document.documentElement,body=document.body;
 const wide=matchMedia('(min-width:871px) and (orientation:landscape)');
 let preferred=null, width=0, drag=null;
 try{const n=Number(localStorage.getItem(preference)??localStorage.getItem('paper-proof:rail-width'));if(Number.isFinite(n)&&n>0)preferred=n;}catch{}
 const limits=()=>{
  const min=Math.round(parseFloat(getComputedStyle(root).getPropertyValue('--rail')))||254;
  return [min,Math.max(min,Math.min(MAX_WIDTH,workspace.clientWidth-MIN_PAPER))];
 };
 function apply(value=preferred){
  const [min,max]=limits();
  if(!wide.matches){root.style.removeProperty('--reader-rail-width');return;}
  width=Math.max(min,Math.min(max,Math.round(value??(workspace.clientWidth<=1120?310:344))));
  root.style.setProperty('--reader-rail-width',width+'px');
  handle.setAttribute('aria-valuemin',String(min));
  handle.setAttribute('aria-valuemax',String(max));
  handle.setAttribute('aria-valuenow',String(width));
 }
 function set(value){
  preferred=value;
  try{localStorage.removeItem('paper-proof:rail-width');if(value===null)localStorage.removeItem(preference);else localStorage.setItem(preference,String(value));}catch{}
  apply();
 }
 const end=(event,commit=true)=>{
  if(!drag||event.pointerId!==drag.id)return;
  const id=drag.id;drag=null;body.classList.remove('resizing-reader-rail');
  if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
  if(commit)set(width);else apply();
 };
 handle.addEventListener('pointerdown',e=>{
  if(!wide.matches||drag||e.button!==0)return;
  drag={id:e.pointerId,x:e.clientX,width};
  handle.focus({preventScroll:true});
  handle.setPointerCapture(e.pointerId);
  body.classList.add('resizing-reader-rail');
  e.preventDefault();
 });
 handle.addEventListener('pointermove',e=>{
  if(drag?.id===e.pointerId)apply(drag.width+e.clientX-drag.x);
 });
 handle.addEventListener('pointerup',e=>end(e));
 handle.addEventListener('pointercancel',e=>end(e,false));
 handle.addEventListener('lostpointercapture',e=>end(e,false));
 handle.addEventListener('dblclick',()=>set(null));
 handle.addEventListener('keydown',e=>{
  if(!wide.matches)return;
  const step=e.shiftKey?48:16, [min,max]=limits();
  const next={ArrowLeft:width-step,ArrowRight:width+step,Home:min,End:max}[e.key];
  if(next===undefined)return;
  e.preventDefault();apply(next);set(width);
 });
 const sync=()=>{
  if(!wide.matches&&drag)end({pointerId:drag.id},false);
  if(!drag)apply();
 };
 wide.addEventListener('change',sync);
 new ResizeObserver(sync).observe(workspace);
 apply();
}
