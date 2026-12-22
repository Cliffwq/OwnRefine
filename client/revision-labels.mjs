import {tr} from './i18n.mjs';
// Sizes are PDF points. Keep one font size across the occupied lines when
// possible, then let the reader apply the current zoom, not a squeezed font.
const order=(a,b)=>a.box[0]-b.box[0]||Math.abs(a.box[2]-b.box[2])>1.35&&a.box[2]-b.box[2]||a.box[1]-b.box[1];
export function distributeOldText(value,marks,measure){
 const text=String(value??'').replace(/\s+/g,' ').trim();
 if(!text||typeof measure!=='function')return new Map();
 const slots=marks.map((box,index)=>({box,index,width:Number(box[3])*.96,max:(Number(box[5])-.32)/1.18})).filter(s=>s.width>1&&s.max>.6).sort(order);
 if(!slots.length)return new Map();
 const chunks=text.match(/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\s+|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)??[];
 const advance=(f,balance=false)=>{
  const out=new Map();let at=0;
  const usable=slots.filter(s=>f<=s.max);
  const suffix=usable.map((_,i)=>usable.slice(i).reduce((w,s)=>w+s.width,0));
  for(const [i,s] of usable.entries()){
   if(at===chunks.length)break;
   const fits=t=>measure(t)*f<=s.width;
   const remaining=balance?measure(chunks.slice(at).join('').trim()):0;
   const ideal=balance&&i+1<usable.length?remaining*s.width/suffix[i]*1.09:Infinity;
   let line='';
   while(at<chunks.length){
    const separating=/^\s+$/.test(chunks[at]);
    if(separating){const next=chunks[at+1];if(!line){at++;continue;}if(!next||!fits(line+' '+next)||measure(line+' '+next)>ideal)break;line+=' ';at++;continue;}
    const candidate=line+chunks[at];
    if(fits(candidate)&&(!line||measure(candidate)<=ideal)){line=candidate;at++;continue;}
    break;
   }
   if(line.trim())out.set(s.index,line.trim());
  }
  return {out,complete:at===chunks.length};
 };
 const largest=Math.min(7.8,Math.max(...slots.map(s=>s.max))), smallest=Math.min(largest,2.8);
 let given=advance(smallest),font=smallest;
 if(given.complete){
  let lo=smallest,hi=largest;
  for(let i=0;i<12;i++){
   const mid=(lo+hi)/2,chance=advance(mid);
   if(chance.complete){lo=mid;given=chance;}else hi=mid;
  }
  font=lo;
  // In a tight LaTeX leading, line height alone can force a small font even
  // when the paragraph has several wide green rows. Don't then cram the whole
  // paragraph into the first box just because its tiny type happens to fit.
  const candidate=slots.find(s=>font<=s.max);
  if(candidate&&measure(text)*Math.max(font,4.5)>candidate.width*.80){
   const spread=advance(font,true);
   if(spread.complete&&spread.out.size>given.out.size)given=spread;
  }
 }else{
  // Do not split “Figure” into “Fig” and “ure” across separate equation
  // boxes. Skip frames too narrow for the next word and keep a full-text link.
  given=advance(smallest);
  if(!given.complete&&given.out.size){
   const [k,t]=[...given.out].at(-1),s=slots.find(x=>x.index===k),chars=Array.from(t);
   const ending=measure(tr('… More'))*font<=s.width?tr('… More'):'…';
   while(chars.length&&measure(chars.join('').trimEnd()+ending)*font>s.width)chars.pop();
   if(measure(ending)*font<=s.width)given.out.set(k,chars.join('').trimEnd()+ending);
  }else if(!given.complete){
   const large=slots.filter(s=>s.max>=font&&measure(tr('More'))*font<=s.width).sort((a,b)=>b.width-a.width)[0];
   if(large)given.out.set(large.index,tr('More'));
  }
 }
 return new Map([...given.out].map(([k,t])=>[k,{text:t,font,complete:given.complete}]));
}
