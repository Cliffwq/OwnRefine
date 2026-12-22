// A PDF line is a position, not an editorial unit. Align the text stream, and
// project genuinely changed ranges back onto the original PDF's glyph runs.
export const textDiffSchema=4;
export const normalizeText=s=>String(s??'').normalize('NFC').replace(/[ﬀﬁﬂﬃﬄﬅﬆ]/g,c=>({'ﬀ':'ff','ﬁ':'fi','ﬂ':'fl','ﬃ':'ffi','ﬄ':'ffl','ﬅ':'st','ﬆ':'st'})[c]).replace(/[\u00ad\u200b]/g,'').replace(/\s+/g,' ').trim();
const name=s=>normalizeText(s).replace(/[.\s]+$/,'');
const sectionPrefix=/^\s*(?:(?:Chapter|Appendix)\s+)?(?:\d+(?:\.\d+){0,6}\.?|[A-Z](?:\.\d+){0,6}\.)\s+/;
const captionPrefix=/^\s*(?:Figure|Table)\s+(?:[A-Z]?[.\-]?)?\d+(?:\.\d+)*(?:[.:])?\s+/i;
const markSpace=s=>/^\s+$/.test(s);

function texPlain(s,keepPunctuation=false){
 return (keepPunctuation?normalizeText:name)(s.replace(/\\texorpdfstring\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g,'$2')
   .replace(/\\(?:textasciitilde|nobreakspace)\b/g,' ').replace(/\\[ ,;:!]/g,' ')
   .replace(/\\(?:label|index|phantomsection)\s*\{[^{}]*\}/g,'')
   .replace(/\\[a-zA-Z@]+\*?/g,'').replace(/\\([&%_$#{}])/g,'$1').replace(/[{}]/g,'').replace(/~/g,' '));
}
const refCommand=/\\(?:ref|autoref|Autoref|pageref|eqref|cref|Cref|vref|Vref)\*?\s*\{([^{}]{1,160})\}/g;
const numeric=/^\p{N}+(?:[.,]\p{N}+)*$/u;
function bracesAt(s,start){
 if(s[start]!=='{')return null;
 let count=1,i=start+1;
 for(;i<s.length&&count;i++){
  if(s[i]==='\\'&&/[{}]/.test(s[i+1]??'')){i++;continue;}
  if(s[i]==='{')count++;else if(s[i]==='}')count--;
 }
 return count?null:[s.slice(start+1,i-1),i];
}
function auxDestinations(state){
 const result=new Map();
 for(const [name,source] of Object.entries(state?.files??{}))if(/\.aux$/i.test(name)&&typeof source==='string'){
  for(const m of source.matchAll(/\\newlabel\s*(?=\{)/g)){
   const label=bracesAt(source,m.index+m[0].length);if(!label||label[0].endsWith('@cref'))continue;
   const fields=bracesAt(source,label[1]);if(!fields)continue;
   let at=0,values=[];for(let i=0;i<4;i++){const next=bracesAt(fields[0],at);if(!next)break;values.push(next[0]);at=next[1];}
   const dest=values[3];if(!dest||!values[0])continue;
   if(!result.has(dest))result.set(dest,new Set());result.get(dest).add(label[0]);
  }
 }
 return result;
}
function literalContext(s){
 return [...wordsOf(texPlain(s,true))].map(v=>normalizeText(v[0])).filter(k=>/[\p{L}\p{N}]/u.test(k));
}
export function sourceGuide(sources=[],state=null){
 const headings=new Map(),captions=new Set(),words=new Set(),running=new Set(),formats=new Map(),references=[];
 const saveFormat=(raw,kind)=>{
  if(raw.length>10000)return;
  const content=texPlain(raw,true),key=[...wordsOf(content)].map(v=>normalizeText(v[0])).filter(Boolean).join('\0');
  if(!key)return;
  const old=formats.get(key);if(old)old.add(kind);else formats.set(key,new Set([kind]));
 };
 for(const value of sources){
  if(typeof value!=='string'||value.length>1_600_000)continue;
  const source=value.replace(/(^|[^\\])%[^\r\n]*/gm,'$1');
  const commands=/\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|TABLE|FIGURE|markboth|markright|fancyhead|fancyfoot|textbf|emph|textit|texttt|mathbf|boldsymbol|bm)(\*)?\s*(?:\[[^\]]*\]\s*)?\{/g;
  for(const m of source.matchAll(commands)){
   const start=m.index+m[0].length;let depth=1,k=start;
   for(;depth&&k<source.length&&k<start+1200;k++){
    if(source[k]==='\\'&&/[{}]/.test(source[k+1]??'')){k++;continue}
    if(source[k]==='{')depth++;else if(source[k]==='}')depth--;
   }
   if(depth)continue;let body=source.slice(start,k-1);
   // INFORMS uses \TABLE{caption}{body}{note}, \FIGURE{image}{caption}{note}.
   if(m[1]==='FIGURE'){while(/\s/.test(source[k]??''))k++;const caption=bracesAt(source,k);if(!caption)continue;body=caption[0];}
   const title=texPlain(body);if(!title)continue;
   if(/^(?:textbf|mathbf|boldsymbol|bm|emph|textit|texttt)$/.test(m[1])){saveFormat(body,/^(?:emph|textit)$/.test(m[1])?'italic':m[1]==='texttt'?'monospace':'bold');continue;}
   if(/^(?:caption|TABLE|FIGURE)$/.test(m[1]))captions.add(title);else if(/^(?:mark|fancy)/.test(m[1]))running.add(title);
   else headings.set(title,!m[2]||headings.get(title)===true);
  }
  const refs=[...source.matchAll(refCommand)];
  for(let i=0;i<refs.length;i++){
   const m=refs[i],end=m.index+m[0].length;
   const a=literalContext(source.slice(Math.max(0,m.index-115,i?refs[i-1].index+refs[i-1][0].length:0),m.index)).slice(-6).reverse();
   const b=literalContext(source.slice(end,Math.min(source.length,end+115,refs[i+1]?.index??source.length))).slice(0,6);
   references.push({label:m[1],a,b});
  }
  for(const m of source.matchAll(/\\\(([\s\S]{1,5000}?)\\\)|(?<![\\$])\$(?!\$)([^$\r\n]{1,5000})(?<!\\)\$(?!\$)/g))saveFormat(m[1]??m[2],'inline math');
  for(const m of source.matchAll(/[\p{L}\p{M}]{3,}(?:[-‐][\p{L}\p{M}]{2,})?/gu))words.add(normalizeText(m[0]));
 }
 return {headings,captions,words,running,formats,references,destinations:auxDestinations(state)};
}
function wordsOf(s){
 return s.matchAll(/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{L}[\p{L}\p{M}]*|\p{N}+(?:[.,]\p{N}+)*|[^\s\u00ad\u200b]/gu);
}
function margin(row,doc){
 const h=doc.pages[row.p-1]?.[1]??0;
 return row.y<=Math.min(65,h*.085)?'top':row.y+row.h>=h-Math.min(58,h*.075)?'bottom':'';
}
function pageLabel(row,doc){return String(doc.labels?.[row.p-1]??row.p);}
function headerKey(row,doc,headings){
 let which=margin(row,doc);
 const s=normalizeText(row.text),parts=s.split(' '),p=pageLabel(row,doc);
 const hasPageAtEnd=parts.at(-1)===p,hasPageAtStart=parts[0]===p;
 if(hasPageAtEnd)parts.pop();else if(hasPageAtStart)parts.shift();
 const remaining=parts.join(' '),prefix=remaining.match(sectionPrefix),caption=name(remaining.slice(prefix?.[0]?.length??0));
 const runningHeading=headings.has(caption.toLowerCase())&&!!caption&&caption===caption.toUpperCase();
 // Some classes leave a generous top margin (article's headings is around
 // 96 pt). Treat that region as chrome only with evidence of a known running
 // heading paired with the physical page number; recurrence is still required.
 if(!which&&row.y<=Math.min(130,(doc.pages[row.p-1]?.[1]??0)*.168)&&runningHeading&&(hasPageAtEnd||hasPageAtStart))which='top';
 if(!which)return '';
 if(runningHeading)return which+'\0'+caption.toLowerCase();
 return which+'\0'+parts.join(' ');
}
function shape(doc,guide){
 // A body heading may be flagged even if a macro set an inaccurate bookmark
 // position: match its actual printed title, not just Y or a leading digit.
 const nav=new Set((doc.toc??[]).map(e=>name(e[1])));
 const generated=[...new Set([...nav,...[...guide.headings].filter(([,auto])=>auto).map(([h])=>h)])].filter(h=>h.length>=3&&guide.headings.get(h)!==false).sort((a,b)=>b.length-a.length);
 const knownHeadings=new Set(generated.map(x=>x.toLowerCase())),repeated=new Map();
 for(const row of doc.rows){const k=headerKey(row,doc,knownHeadings);if(!k||k.endsWith('\0'))continue;let v=repeated.get(k);if(!v)repeated.set(k,v=new Set());v.add(row.p)}
 const possiblePageNums=doc.rows.filter(r=>margin(r,doc)&&normalizeText(r.text)===pageLabel(r,doc));
 const captions=[...guide.captions];
 const paginated=new Set(possiblePageNums.map(r=>r.p)).size>=2;
 function restMatches(t,headings){
  const s=name(t);
  return headings.some(h=>s===h||s.startsWith(h+' ')||s.startsWith(h+'.')||s.startsWith(h+':'));
 }
 function skipPrefix(row,next){
  const raw=row.text;
  if(margin(row,doc))return 0;
  const part=raw.match(sectionPrefix);
  if(part&&restMatches(raw.slice(part[0].length),generated))return part[0].length;
  if(next?.p===row.p&&Math.abs(next.y-row.y)<2.5&&restMatches(next.text,generated)&&sectionPrefix.test(raw+' ')&&!normalizeText(raw).includes(' '))return raw.length;
  const fig=raw.match(captionPrefix);
  if(fig&&(restMatches(raw.slice(fig[0].length),captions)||captionStart(raw.slice(fig[0].length))))return fig[0].length;
  if(next?.p===row.p&&Math.abs(next.y-row.y)<12&&captionPrefix.test(raw+' ')&&/^(?:Figure|Table)\s+[\d.A-Z]+[.:]?$/i.test(normalizeText(raw))&&captionStart(next.text))return raw.length;
  return 0;
 }
 function captionStart(text){
  const words=literalContext(text);if(words.length<3)return false;
  const head=words.slice(0,Math.min(5,words.length)).join(' ');
  return captions.some(s=>{const a=literalContext(s).join(' ');return a===head||a.startsWith(head+' ');});
 }
 return doc.rows.flatMap((row,i)=>{
  const s=normalizeText(row.text), k=headerKey(row,doc,knownHeadings);
  const directlyAuthored=guide.running.has(s), band=margin(row,doc);
  if(!directlyAuthored&&((repeated.get(k)?.size??0)>=2||(paginated&&band&&s===pageLabel(row,doc))))return [];
  const skip=skipPrefix(row,doc.rows[i+1]),raw=row.text.slice(skip);
  const tokens=[...wordsOf(raw)].map(m=>({key:normalizeText(m[0]),text:m[0],parts:[{row,i,lo:m.index+skip,hi:m.index+skip+m[0].length}]})).filter(t=>t.key);
  if(tokens.length&&!band){
   const head=raw.replace(/^\s*[.·:]\s+/,'');
   const section=generated.find(h=>restMatches(head,[h]));
   if(section){
    const keys=[...wordsOf(section)].map(m=>normalizeText(m[0]));
    const offset=head!==raw?1:0;
    if(keys.length&&keys.every((k,n)=>tokens[n+offset]?.key===k))tokens[offset].sectionAnchor={name:keys.join('\0'),length:keys.length};
   }
  }
  return tokens;
 });
}
function useReferenceKeys(tokens,doc,guide,locate){
 if(!guide.references.length||!doc.links?.length)return;
 const pageLinks=new Map();
 for(const l of doc.links){if(!pageLinks.has(l.p))pageLinks.set(l.p,[]);pageLinks.get(l.p).push(l);}
 const linked=new Map();
 for(const [i,t] of tokens.entries()){
  if(!numeric.test(t.key))continue;
  const q=t.parts[0],range=pageLinks.get(q.row.p)?.filter(l=>q.row.y<l.y+l.h+2&&q.row.y+q.row.h>l.y-2);
  if(!range?.length)continue;
  const box=locate(q.row,q.lo,q.hi,false)[0];if(!box)continue;
  const x=box[1]+box[3]/2,y=box[2]+box[4]/2;
  const actual=range.filter(l=>{
   if(y<l.y-2.3||y>l.y+l.h+2.3)return false;
   const overlap=Math.min(box[1]+box[3],l.x+l.w)-Math.max(box[1],l.x);
   if(x>=l.x-1.4&&x<=l.x+l.w+1.4)return true;
   // Font proxy interpolation may shift a short digit inside an entire saved
   // text run. Only accept a near miss when the actual link overlaps that run
   // and its generated counter independently agrees with the printed token.
   return overlap>.25&&l.dest.endsWith('.'+t.key)&&x>=l.x-3&&x<=l.x+l.w+3;
  });
  const targets=new Set(actual.map(l=>l.dest));if(targets.size===1)linked.set(i,actual[0].dest);
 }
 const used=new Set(guide.references.map(r=>r.label));
 const choices=new Map(),guesses=new Map();
 const wordNeighbors=(i,dir)=>{
  const list=[];
  for(let j=i+dir;j>=0&&j<tokens.length&&list.length<6;j+=dir){
   if(linked.has(j))break;
   if(/[\p{L}\p{N}]/u.test(tokens[j].key))list.push(tokens[j].key);
  }
  return list;
 };
 const prefix=(a,b)=>{let n=0;while(n<Math.min(a.length,b.length)&&a[n]===b[n])n++;return n;};
 for(const [i,dest] of linked){
  const declared=[...(guide.destinations.get(dest)??[])].filter(x=>used.has(x));
  if(declared.length===1){choices.set(i,declared[0]);continue;}
  const a=wordNeighbors(i,-1),b=wordNeighbors(i,1),scores=new Map();
  for(const r of guide.references){
   if(declared.length&&!declared.includes(r.label))continue;
   const n=prefix(a,r.a),m=prefix(b,r.b),s=n+m;
   if(s>=5&&(n>=2&&m>=2||Math.max(n,m)>=5))scores.set(r.label,Math.max(scores.get(r.label)??0,s));
  }
  const ranked=[...scores].sort((x,y)=>y[1]-x[1]);
  if(ranked.length&&ranked[0][1]>(ranked[1]?.[1]??0)){
   choices.set(i,ranked[0][0]);
   if(!guesses.has(dest))guesses.set(dest,new Set());guesses.get(dest).add(ranked[0][0]);
  }
 }
 for(const [i,dest] of linked){
  const known=guesses.get(dest), label=choices.get(i)??(known?.size===1?[...known][0]:null);
  if(label)tokens[i].key='ref:'+label;
 }
}
function joinWrap(tokens,others,guide){
 const keys=new Set(others.map(t=>t.key)), result=[];
 for(let i=0;i<tokens.length;i++){
  const a=tokens[i],dash=tokens[i+1],b=tokens[i+2],x=a.parts[0],d=dash?.parts[0],y=b?.parts[0];
  if(d&&y&&/^[-‐]$/.test(dash.key)&&/\p{L}$/u.test(a.key)&&/^\p{L}/u.test(b.key)&&
     x.row===d.row&&d.lo===x.hi&&!d.row.text.slice(d.hi).trim()&&y.i>x.i&&y.i<=x.i+4&&!y.row.text.slice(0,y.lo).trim()){
   const clean=a.key+b.key;
   if((keys.has(clean)||guide.words.has(clean))&&!guide.words.has(a.key+'-'+b.key)){
    result.push({key:clean,text:a.text+b.text,parts:[x,y],merged:true});i+=2;continue;
   }
  }
  result.push(a);
 }
 return result;
}
function longestIncreasing(links){
 const tails=[],idx=[],prev=[];
 for(let i=0;i<links.length;i++){
  const y=links[i][1];let a=0,b=tails.length;
  while(a<b){const m=(a+b)>>1;if(tails[m]<y)a=m+1;else b=m;}
  prev[i]=a?idx[a-1]:-1;tails[a]=y;idx[a]=i;
 }
 const out=[];for(let i=idx.at(-1)??-1;i>=0;i=prev[i])out.push(links[i]);return out.reverse();
}
function anchors(a,b){
 const count=5;
 function index(t){const out=new Map();for(let i=0;i+count<=t.length;i++){
  const k=t.slice(i,i+count).map(x=>x.key).join('\0');out.set(k,out.has(k)?-1:i);
 }return out;}
 const x=index(a),y=index(b),pairs=[];
 for(const [k,i] of x){const j=y.get(k);if(i>=0&&j>=0)pairs.push([i,j,count]);}
 function headingIndex(tokens){
  const out=new Map();tokens.forEach((t,i)=>{const q=t.sectionAnchor;if(q)out.set(q.name,out.has(q.name)?null:{i,n:q.length});});return out;
 }
 // Headings as short as “Data Challenges” form real boundaries. A long
 // replacement must not swallow that unchanged heading for lacking 5 words.
 const starts=headingIndex(a),ends=headingIndex(b);
 for(const [k,p] of starts){const q=ends.get(k);if(p&&q&&p.n===q.n)pairs.push([p.i,q.i,p.n]);}
 pairs.sort((u,v)=>u[0]-v[0]||u[1]-v[1]||v[2]-u[2]);
 const result=[];let ai=0,bi=0;
 for(const [i,j,n] of longestIncreasing(pairs.filter((p,i)=>!i||pairs[i-1][0]!==p[0]||pairs[i-1][1]!==p[1])))if(i>=ai&&j>=bi){result.push([i,j,n]);ai=i+n;bi=j+n;}
 return result;
}
function matchingTokens(a,b){
 const stable=[...anchors(a,b),[a.length,b.length,0]],out=[];let x=0,y=0,budget=1_600_000;
 function middle(i,j,u,v){
  while(i<u&&j<v&&a[i].key===b[j].key)out.push([i++,j++]);
  let tail=0;
  while(i+tail<u&&j+tail<v&&a[u-1-tail].key===b[v-1-tail].key)tail++;
  const n=u-i-tail,m=v-j-tail,stride=m+1;
  if(n&&m&&n*m<=Math.min(125_000,budget)&&!(Math.max(n,m)>90&&Math.min(n,m)*5<Math.max(n,m))){
   budget-=n*m;const dp=new Uint16Array((n+1)*stride);
   for(let q=n-1;q>=0;q--)for(let w=m-1;w>=0;w--){const k=q*stride+w;dp[k]=a[i+q].key===b[j+w].key?1+dp[k+stride+1]:Math.max(dp[k+stride],dp[k+1]);}
   let q=0,w=0;
   while(q<n&&w<m){
    if(a[i+q].key===b[j+w].key){out.push([i+q,j+w]);q++;w++}
    else if(dp[(q+1)*stride+w]>=dp[q*stride+w+1])q++;else w++;
   }
  }
  for(let k=tail;k>0;k--)out.push([u-k,v-k]);
 }
 for(const [i,j,n] of stable){middle(x,y,i,j);for(let k=0;k<n;k++)out.push([i+k,j+k]);x=i+n;y=j+n;}
 return out;
}
function ranges(a,b,matches){
 const out=[];let i=0,j=0;
 for(const [x,y] of [...matches,[a.length,b.length]]){
  if(x!==i||y!==j){
   const q=out.at(-1), bridge=q?i-q[1]:999, words=q?b.slice(q[3],j):[];
   const tiny=q&&bridge>=0&&bridge<=2&&j-q[3]===bridge&&
    words.every(t=>!/\p{N}/u.test(t.key))&&words.map(t=>t.key).join('').length<=10&&
    (!bridge||a[q[1]]?.parts[0].row===a[i-1]?.parts.at(-1).row||b[q[3]]?.parts[0].row===b[j-1]?.parts.at(-1).row);
   if(tiny){q[1]=x;q[3]=y;}else out.push([i,x,j,y]);
  }
  i=x+1;j=y+1;
 }
 return out;
}
function assemble(tokens){
 let text='',prev;
 for(const t of tokens){
  const a=t.parts[0],b=t.parts.at(-1);
  if(prev){const gap=prev.row===a.row?a.row.text.slice(prev.hi,a.lo):' ';if(gap&&markSpace(gap))text+=' ';}
  text+=t.text;prev=b;
 }
 return normalizeText(text);
}
function rangeGeometry(tokens,locate){
 const run=[];
 for(const {parts} of tokens)for(const r of parts){
  const old=run.at(-1);if(old?.row===r.row)old.hi=r.hi;else run.push({...r});
 }
 return run.flatMap(r=>locate(r.row,r.lo,r.hi,false));
}
function findSequence(tokens,phrase,limit=2){
 const out=[],n=phrase.length;
 for(let i=0;i+n<=tokens.length;i++){
   if(tokens[i].key!==phrase[0]||tokens[i+n-1].key!==phrase[n-1])continue;
   let j=1;while(j<n&&tokens[i+j].key===phrase[j])j++;
   if(j===n){out.push([i,i+n]);if(out.length>=limit)break;}
 }
 return out;
}
function formattedRange(tokens,phrase){
 const exact=findSequence(tokens,phrase);
 if(exact.length===1)return exact[0];
 if(exact.length||phrase.length<22)return null;
 // A TeX macro may print citation text that is not in the source argument.
 // Only extend between unique exact endpoints and a plausible span length.
 const first=findSequence(tokens,phrase.slice(0,7)), last=findSequence(tokens,phrase.slice(-7));
 if(first.length!==1||last.length!==1)return null;
 const [i]=first[0],[,j]=last[0],n=j-i;
 return n>=phrase.length*.82&&n<=phrase.length*1.28?[i,j]:null;
}
const styleChange=(before,after)=>[...after].filter(k=>!before.has(k)).map(k=>'Applied '+k)
 .concat([...before].filter(k=>!after.has(k)).map(k=>'Removed '+k)).join(', ');

// Floats and page reflow can reverse two blocks. An order-preserving diff
// then reports a surviving passage as a deletion and a faraway insertion.
// Only rescue literal, unique, source-confirmed changes of style.
function displacedFormats(previous,current,a,b,matches,locate,origin){
 const paired=new Map(matches), left=new Set(),right=new Set(),items=[];
 for(const key of new Set([...previous.keys(),...current.keys()])){
  const format=styleChange(previous.get(key)??new Set(),current.get(key)??new Set());
  if(!format)continue;
  const words=key.split('\0');if(words.length<5||words.length>950)continue;
  const old=findSequence(a,words),fresh=findSequence(b,words);
  if(old.length!==1||fresh.length!==1)continue;
  const [i,x]=old[0],[j,y]=fresh[0];
  if(words.some((_,k)=>paired.get(i+k)===j+k||left.has(i+k)||right.has(j+k)))continue;
  const run=b.slice(j,y), marks=rangeGeometry(run,locate);if(!marks.length)continue;
  const text=assemble(run).slice(0,14000);
  items.push({...origin(i,x),kind:'format',format,old:text,new:text,marks:marks.slice(0,240),reflowed:true});
  words.forEach((_,k)=>{left.add(i+k);right.add(j+k)});
 }
 return {items,left,right};
}
function formatLocations(previous,current,comparison,a,b,edits,locate,origin){
 const result=[],known=new Set([...previous.keys(),...current.keys()]);
 const paired=new Map(comparison.map(([i,j])=>[j,i]));
 const changed=j=>edits.some(e=>j>=e.j&&j<e.y&&e.old!==e.new);
 for(const key of known){
  const before=previous.get(key)??new Set(),after=current.get(key)??new Set();
  if(before.size===after.size&&[...before].every(x=>after.has(x)))continue;
  const phrase=key.split('\0');if(phrase.length>950)continue;
  const old=formattedRange(a,phrase),fresh=formattedRange(b,phrase);
  if(!old||!fresh)continue;
  const [i,x]=old,[j,y]=fresh;
  // The same phrase must survive at the same semantic occurrence. This keeps
  // formatted headings moved by TeX and repeated phrases from leaking marks.
  const selected=b.slice(j,y).filter((_,k)=>paired.get(j+k)>=i&&paired.get(j+k)<x&&!changed(j+k));
  if(selected.length<Math.ceil((y-j)*.92))continue;
  const geometry=rangeGeometry(selected,locate);if(!geometry.length)continue;
  const label=styleChange(before,after);
  const text=assemble(selected);
  result.push({...origin(i,x),kind:'format',format:label,old:text.slice(0,14000),new:text.slice(0,14000),marks:geometry.slice(0,240)});
 }
 return result;
}
export function compareText(prior,current,locate,{before=sourceGuide(),after=sourceGuide(),captureOrigins=false}={}){
 if(!prior)return [];
 const left=shape(prior,before),right=shape(current,after);
 useReferenceKeys(left,prior,before,locate);useReferenceKeys(right,current,after,locate);
 let a=joinWrap(left,right,before),b=joinWrap(right,left,after);
 // Only kept in memory when resolving archived annotations. Persisted
 // revision metadata and the normal compilation path stay unchanged.
 function origin(i,x){
  if(!captureOrigins)return {};
  const span=rangeGeometry(a.slice(i,x),locate);
  if(i===x){
   // A pure insertion sits between surviving glyphs in the old proof.
   const next=a[i]?.parts[0],prev=a[i-1]?.parts.at(-1);
   if(next)span.push(...locate(next.row,next.lo,next.lo+1,false));
   if(prev)span.push(...locate(prev.row,prev.hi-1,prev.hi,false));
  }
  return {origin:span.slice(0,240).map(([p,x,y,w,h])=>{
   const [width,height]=prior.pages[p-1];
   return [p,x/width,y/height,w/width,h/height];
  })};
 }
 let matches=matchingTokens(a,b);
 const result=[];
 if(captureOrigins&&before.formats&&after.formats){
  const displaced=displacedFormats(before.formats,after.formats,a,b,matches,locate,origin);
  if(displaced.items.length){
   result.push(...displaced.items);
   a=a.filter((_,i)=>!displaced.left.has(i));b=b.filter((_,j)=>!displaced.right.has(j));
   matches=matchingTokens(a,b);
  }
 }
 const edits=ranges(a,b,matches).map(([i,x,j,y])=>({i,x,j,y,old:assemble(a.slice(i,x)),new:assemble(b.slice(j,y))}));
 // The same distinctive block moved, e.g. a float changed pages. Do not
 // display it as both a deletion and an insertion.
 const removed=new Map(),added=new Map();
 for(const e of edits){
  const t=!e.new&&e.x-e.i>=7?removed:!e.old&&e.y-e.j>=7?added:null,k=(e.old||e.new).replace(/^[\s.]+|[\s.]+$/g,'');
  if(t)t.set(k,t.has(k)?null:e);
 }
 const moved=new Set();for(const [key,e] of removed)if(e&&added.get(key)){moved.add(e);moved.add(added.get(key));}
 for(const e of edits){
  if(result.length>=300)break;
  if(moved.has(e)||e.old===e.new)continue;
  const kind=e.old?(e.new?'replace':'delete'):'insert';
  let marks=rangeGeometry(b.slice(e.j,e.y),locate);
  if(kind==='delete'){
   const v=b[e.j]?.parts?.[0]??b[e.j-1]?.parts?.at(-1);
   if(v)marks=locate(v.row,v.lo,Math.min(v.hi,v.lo+1),true).slice(0,1);
  }
  if(marks.length)result.push({...origin(e.i,e.x),kind,old:e.old.slice(0,14000),new:e.new.slice(0,14000),marks:marks.slice(0,240),
   ...(e.old.length>14000?{oldTruncated:true}:{}),...(e.new.length>14000?{newTruncated:true}:{})});
 }
 if(before.formats&&after.formats&&(before.formats.size||after.formats.size))result.push(...formatLocations(before.formats,after.formats,matches,a,b,edits,locate,origin));
 return result.slice(0,300);
}
