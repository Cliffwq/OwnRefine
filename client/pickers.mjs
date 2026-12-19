// Keep form values and existing change handlers on the original selects.
const triggers=new WeakMap();
let current;
const nameOf=s=>s.getAttribute('aria-label')||s.parentElement.firstChild.textContent.trim();
function sync(s){
 const button=triggers.get(s);
 if(!button)return;
 const value=s.selectedOptions[0]?.label||'';
 button.disabled=s.disabled||!s.options.length;
 button.setAttribute('aria-label',[nameOf(s),value].filter(Boolean).join(', '));
 if(button.firstChild)button.firstChild.textContent=value;
}
function enhance(s){
 if(triggers.has(s))return;
 // The settings pane clones the portal preferences, including their markup.
 if(s.previousElementSibling?.matches('.choice-trigger'))s.previousElementSibling.remove();
 const b=document.createElement('button');
 b.type='button';
 b.className='choice-trigger';
 b.setAttribute('aria-haspopup','listbox');
 b.setAttribute('aria-expanded','false');
 if(!s.closest('.own-header,.zoom'))b.append(document.createElement('span'));
 s.hidden=true;
 s.before(b);
 triggers.set(s,b);
 sync(s);
 b.onclick=()=>current?.button===b?close():open(s,b);
 b.onkeydown=e=>{
  if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();open(s,b)}
 };
 const observer=new MutationObserver(()=>sync(s));
 observer.observe(s,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','aria-label']});
}
function close(restore=false){
 if(!current)return;
 const {panel,button}=current;
 current=null;
 panel.remove();
 button.setAttribute('aria-expanded','false');
 button.removeAttribute('aria-controls');
 if(restore)button.focus({preventScroll:true});
}
function open(s,button){
 close();
 const panel=document.createElement('div');
 panel.className='choice-menu';
 panel.id='choice-list';
 panel.tabIndex=-1;
 panel.setAttribute('role','listbox');
 panel.setAttribute('aria-label',nameOf(s));
 const items=Array.from(s.options).filter(o=>!o.hidden&&!o.disabled);
 if(!items.length)return;
 let index=Math.max(0,items.indexOf(s.selectedOptions[0]));
 function choose(item){
  close(true);
  if(item.selected)return;
  item.selected=true;
  s.dispatchEvent(new Event('input',{bubbles:true}));
  s.dispatchEvent(new Event('change',{bubbles:true}));
  sync(s);
 }
 function highlight(i){
  panel.children[index]?.classList.remove('highlight');
  index=(i+items.length)%items.length;
  const row=panel.children[index];
  row.classList.add('highlight');
  panel.setAttribute('aria-activedescendant',row.id);
  row.scrollIntoView({block:'nearest'});
 }
 items.forEach((o,i)=>{
  const row=document.createElement('div');
  row.id='choice-row-'+i;
  row.setAttribute('role','option');
  row.setAttribute('aria-selected',String(o.selected));
  row.textContent=o.label;
  if(o.lang)row.lang=o.lang;
  row.onclick=()=>choose(o);
  panel.append(row);
 });
 current={button,panel};
 button.setAttribute('aria-expanded','true');
 button.setAttribute('aria-controls',panel.id);
 (s.closest('dialog')||document.body).append(panel);
 const r=button.getBoundingClientRect(),gap=7,margin=10;
 const below=innerHeight-r.bottom-gap-margin,above=r.top-gap-margin;
 panel.style.minWidth=Math.min(innerWidth-20,Math.max(164,r.width))+'px';
 const up=below<panel.offsetHeight&&above>below;
 panel.style.maxHeight=Math.min(340,up?above:below)+'px';
 const left=s.closest('.own-header')?r.right-panel.offsetWidth:r.left;
 panel.style.left=Math.max(margin,Math.min(left,innerWidth-panel.offsetWidth-margin))+'px';
 panel.style.top=(up?r.top-gap-panel.offsetHeight:r.bottom+gap)+'px';
 panel.focus({preventScroll:true});
 highlight(index);
 let prefix='',last=0;
 panel.onkeydown=e=>{
  e.stopPropagation();
  if(e.key==='Tab'){close(true);return}
  e.preventDefault();
  if(e.key==='Escape')return close(true);
  if(e.key==='Enter'||e.key===' ')return choose(items[index]);
  if(e.key==='Home')return highlight(0);
  if(e.key==='End')return highlight(items.length-1);
  if(e.key==='ArrowDown'||e.key==='ArrowUp')return highlight(index+(e.key==='ArrowDown'?1:-1));
  if(e.key.length===1){
   prefix=(Date.now()-last<650?prefix:'')+e.key.toLowerCase();
   last=Date.now();
   const match=items.findIndex(o=>o.label.toLowerCase().startsWith(prefix));
   if(match>=0)highlight(match);
  }
 };
}
function scan(root){
 if(root.matches?.('select'))enhance(root);
 root.querySelectorAll?.('select').forEach(enhance);
}
scan(document);
// Only settings inserts new controls. Never scan the PDF text layer.
new MutationObserver(records=>{
 if(current&&!current.button.isConnected)close();
 for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1)scan(node);
}).observe(document.getElementById('sideContent'),{childList:true});
document.addEventListener('change',e=>{
 if(e.target.matches('select'))queueMicrotask(()=>document.querySelectorAll('select').forEach(sync));
});
document.addEventListener('pointerdown',e=>{
 if(current&&!current.panel.contains(e.target)&&!current.button.contains(e.target))close();
},true);
document.addEventListener('scroll',e=>{if(current&&!current.panel.contains(e.target))close()},true);
document.addEventListener('close',()=>close(),true);
window.addEventListener('resize',()=>close());
