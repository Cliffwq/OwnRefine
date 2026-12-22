import zh from './i18n/zh-CN.mjs';

const key='ownrefine.language';
export function chooseLanguage(saved,browser){
  if(saved==='zh-CN'||saved==='en')return saved;
  return /^zh(?:-|$)/i.test(browser||'zh')?'zh-CN':'en';
}
let saved;
try{saved=localStorage.getItem(key)??localStorage.getItem('ownleaf.language')}catch{}
export let locale=chooseLanguage(saved,typeof document==='undefined'?'zh':navigator.language);
export const english=()=>locale==='en';
const punctuation={pageSuffix:'',itemSuffix:'',colonSeparator:': ',listSeparator:', ',closeParen:')',fullStop:'.'};
export function tr(source){
  if(!english()&&Object.hasOwn(zh,source))return zh[source];
  if(Object.hasOwn(punctuation,source))return punctuation[source];
  return source;
}

export function compileTiming(force,trace){
  const sec=ms=>(ms/1000).toFixed(2);
  return english()?`${force?'Force recompile':'Temporary build'}: LaTeX × ${trace.passes}, BibTeX × ${trace.bibRuns}. Files ${sec(trace.inputMs)} s and engine ${sec(trace.engineMs)} s in parallel, typesetting and checks ${sec(trace.localMs)} s. Total ${sec(trace.wallMs)} s.`:`${force?tr('Force recompile'):tr('Temporary build')}：${trace.passes} 遍，BibTeX ${trace.bibRuns} 次。源件 ${sec(trace.inputMs)} 秒、引擎 ${sec(trace.engineMs)} 秒（并行），排版与核对 ${sec(trace.localMs)} 秒，合计 ${sec(trace.wallMs)} 秒。`;
}

export function localError(message,status){
  const known=tr(message);
  if(!english()||known!==message||!status||!/[一-龥]/.test(message))return known;
  return ({
    400:'Invalid input. Check your entries and try again.',
    401:'Sign in with the owner’s account.',403:'Access denied.',
    404:'The requested item is unavailable.',409:'The project changed. Refresh and try again.',
    412:'The file changed elsewhere. Refresh and try again.',413:'The upload exceeds the size limit.',
    503:'Service unavailable. Please try again.'
  })[status]||('Request failed ('+status+')');
}
export function formatName(value){
  if(!value)return value;
  const styles={'加粗':'bold','斜体':'italic','等宽字':'monospace','行内公式':'inline math'};
  if(!english())return value.split(', ').map(x=>x.replace(/^(Applied|Removed) (bold|italic|monospace|inline math)$/,(_,op,k)=>(op==='Removed'?'取消':'改为')+zh[k])).join('、');
  return value.split('、').map(x=>x.replace(/^(改为|取消)(加粗|斜体|等宽字|行内公式)$/,(_,op,k)=>(op==='取消'?'Removed ':'Applied ')+styles[k])).join(', ');
}

// Bind only the initial HTML shell, before the app inserts any paper or user data.
if(typeof document!=='undefined'){
  const bindings=[];
  const walker=document.createTreeWalker(document,NodeFilter.SHOW_TEXT);
  for(let n=walker.nextNode();n;n=walker.nextNode()){
    const raw=n.data,source=raw.trim();
    if(Object.hasOwn(zh,source))bindings.push(()=>{if(n.isConnected)n.data=raw.replace(source,()=>tr(source))});
  }
  for(const el of document.querySelectorAll('[title],[placeholder],[aria-label]')){
    for(const attr of ['title','placeholder','aria-label']){
      const source=el.getAttribute(attr);
      if(Object.hasOwn(zh,source))bindings.push(()=>el.setAttribute(attr,tr(source)));
    }
  }
  function apply(){
    document.documentElement.lang=locale;
    for(const b of document.querySelectorAll('.own-picker b'))b.textContent=english()?'EN':'中文';
    for(const bind of bindings)bind();
    document.querySelectorAll('select[data-language]').forEach(n=>n.value=locale);
  }
  apply();
  document.addEventListener('change',event=>{
    if(!event.target.matches('select[data-language]'))return;
    locale=chooseLanguage(event.target.value,navigator.language);
    try{localStorage.setItem(key,locale)}catch{}
    apply();
    document.dispatchEvent(new Event('ownrefine-language'));
  });
}

export function counted(n,suffix){
  const label=tr(suffix);
  if(!english()||Number(n)!==1)return n+label;
  return n+label.replace(/\b(notes|files|attachments|edits|changes|references|warnings|passes)\b/,word=>word==='passes'?'pass':word.slice(0,-1));
}
