import {tr} from '../client/i18n.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {compareText,sourceGuide} from '../client/text-revisions.mjs';
import {distributeOldText} from '../client/revision-labels.mjs';

const doc=(pages,toc=[])=>({pages:pages.map(()=>[612,792]),toc,rows:pages.flatMap((rows,p)=>rows.map(([y,text,x=72])=>({p:p+1,y,text,x,h:10,gap:6})))});
const locate=(r,l,h,del)=>[[r.p,r.x+l*3,r.y,del?1.1:(h-l)*3,r.h,r.gap,'']];
const cmp=(a,b,old=[],after=[])=>compareText(a,b,locate,{before:sourceGuide(old),after:sourceGuide(after)});

test('page breaks, rewrap, repeat headers, generated section prefixes and automatic hyphenation are not edits',()=>{
 const header=n=>[[47,n+' Journal of Applied Proofs'],[740,String(n)]];
 const a=doc([[...header(1),[155,'2.3. Scope'],[188,'The interoperabil-'],[207,'ity test ends.']], [...header(2),[190,'Signals do not change.']]],[[2,'Scope',1,150]]);
 const b=doc([[...header(1)], [...header(2),[188,'3.7. Scope'],[217,'The interoperability test'],[235,'ends. Signals do not change.']]],[[2,'Scope',2,180]]);
 assert.deepEqual(cmp(a,b,['\\subsection{Scope} The interoperability test ends.'],['\\subsection{Scope} The interoperability test ends.']),[]);
});
test('true title, dates, references and formulas survive; generated prefix is not highlighted',()=>{
 const a=doc([[[180,'2.1. Previous Survey'],[212,'The observation year was 2024. A cited result is [18].'],[248,'The score is x + 5.']]],[[2,'Previous Survey',1,170]]);
 const b=doc([[[194,'3.2. Revised Survey'],[233,'The observation year was 2026. A cited result is [20].'],[273,'The score is x + 6.']]],[[2,'Revised Survey',1,191]]);
 const changes=cmp(a,b,['\\subsection{Previous Survey}'],['\\subsection{Revised Survey}']);
 assert.deepEqual(changes.map(e=>[e.old,e.new]),[['Previous','Revised'],['2024','2026'],['18','20'],['5','6']]);
 assert.ok(changes[0].marks.every(m=>m[1]>=72+'3.2. '.length*3));
});
test('explicit source formatting is located even when the normalized PDF words are identical',()=>{
 const a=doc([[[167,'Keywords preserve distinctive'],[185,'evidence along the design.'],[211,'Manual investigation resolves ambiguity first,'],[240,'Nothing else in this sample should move.']]]);
 const b=doc([[[167,'Keywords preserve'],[185,'distinctive evidence along the design.'],[211,'Manual investigation resolves ambiguity first,'],[240,'Nothing else in this sample should move.']]]);
 const old='Keywords preserve distinctive evidence along the design.\nManual investigation resolves ambiguity first,';
 const after='\\textbf{Keywords preserve distinctive evidence along the design.}\n\\(\\text{Manual investigation resolves ambiguity first,}\\)';
 const changes=cmp(a,b,[old],[after]);
 assert.deepEqual(changes.map(e=>[e.kind,e.format,e.marks.length]),[['format','Applied bold',2],['format','Applied inline math',1]]);
 assert.deepEqual(changes.every(e=>e.old===e.new),true);
});
test('old text spans the corresponding greens without changing widths and offers overflow indication',()=>{
 const marks=[[2,75,100,39,10,6,''],[2,81,120,43,10,6,''],[3,72,120,88,10,6,'']];
 const text='Previous wording should run continuously through the three separate lines.';
 const w=s=>[...s].length*.56;
 const r=distributeOldText(text,marks,w);
 assert.equal(r.size,3);assert.equal([...r.values()].map(x=>x.text).join(' '),text);
 assert.ok([...r].every(([i,x])=>w(x.text)*x.font<=marks[i][3]*.96+.001));
 const overflow=distributeOldText(text.repeat(20),marks,w);
 assert.equal(overflow.size,3);assert.ok(overflow.get(2).text.endsWith(tr('More')));assert.equal(overflow.get(2).complete,false);
 assert.ok(JSON.stringify(marks).includes('39,10,6'));
 assert.equal(distributeOldText(text,[[1,3,5,10,8,0,'']],w).size,0);
});
test('tight leading does not cram long old text into one row just because it fits at tiny type',()=>{
 const old='The previous paragraph is substantial enough to span several lines. This sample includes three green lines of different widths, and the old paragraph belongs across all three.';
 const boxes=[[1,72,100,340,10,1.9],[1,75,114,360,10,1.9],[1,72,128,329,10,1.9]];
 const rows=distributeOldText(old,boxes,x=>[...x].length*.56);
 assert.equal(rows.size,3);assert.equal([...rows.values()].map(x=>x.text).join(' '),old);
});
function addLink(d,kind,show,at=0){
 const r=d.rows[at],i=r.text.indexOf(show);assert.ok(i>=0);
 d.links??=[];d.links.push({p:r.p,x:r.x+i*3,y:r.y-.3,w:show.length*3,h:r.h+.4,dest:kind});
}
test('same-reference renumbering is suppressed, literal numbers and changed reference targets are not',()=>{
 const a=doc([[[150,'The chronology in Section 2.3 gives ample illustration.'],[185,'See Table 4 for the underlying observations.'],[215,'The manually stated year is 2024.']]]);
 const b=doc([[[154,'The chronology in Section 2.2 gives ample illustration.'],[202,'See Table 2 for the underlying observations.'],[230,'The manually stated year is 2026.']]]);
 addLink(a,'subsection.2.3','2.3');addLink(b,'subsection.2.2','2.2');
 addLink(a,'table.4','4',1);addLink(b,'table.2','2',1);
 const old='The chronology in Section~\\ref{sec:scope} gives ample illustration. See Table~\\ref{tab:population} for the underlying observations. The manually stated year is 2024.';
 const newer='The chronology in Section~\\ref{sec:scope} gives ample illustration. See Table~\\ref{tab:methods} for the underlying observations. The manually stated year is 2026.';
 assert.deepEqual(cmp(a,b,[old],[newer]).map(e=>[e.old,e.new]),[['4','2'],['2024','2026']]);
 const amended=newer.replace('tab:methods','tab:population');
 assert.deepEqual(cmp(a,b,[old],[amended]).map(e=>[e.old,e.new]),[['2024','2026']]);
});
test('verified aux destinations disambiguate numeric hyperlinks when literary context is too short',()=>{
 const a=doc([[[141,'See Figure 6.'],[175,'See Figure 7.']]]),b=doc([[[151,'See Figure 5.'],[196,'See Figure 6.']]]);
 addLink(a,'figure.6','6');addLink(a,'figure.7','7',1);addLink(b,'figure.5','5');addLink(b,'figure.6','6',1);
 const source=['See Figure~\\ref{fig:captionA}. See Figure~\\ref{fig:captionB}.'];
 const aux=(n,m)=>({files:{'.aux':`\\newlabel{fig:captionA}{{${n}}{2}{Old \"A\" with {groups}}{figure.${n}}{}}\n\\newlabel{fig:captionB}{{${m}}{2}{Other}{figure.${m}}{}}`}});
 assert.deepEqual(compareText(a,b,locate,{before:sourceGuide(source,aux(6,7)),after:sourceGuide(source,aux(5,6))}),[]);
});
test('the class-defined table and figure counters are not text when the same caption moves',()=>{
 const a=doc([[[221,'Table 3 Two-dimensional keyword taxonomy.'],[342,'Figure 2 Dataset legend.']]]);
 const b=doc([[[232,'Table 1'],[232,'Two-dimensional keyword taxonomy.',120],[361,'Figure 1 Dataset legend.']]]);
 const source=['\\TABLE{Two-dimensional keyword taxonomy.\\label{ta:tag}}{rows}{note}\n\\FIGURE{\\includegraphics{x.pdf}}{Dataset legend.\\label{fi:tag}}{}'];
 assert.deepEqual(cmp(a,b,source,source),[]);
});
test('a linked digit within a proportional saved text run tolerates a small, verified rectangle offset',()=>{
 const a=doc([[[160,'Independent observations differ. Table 3 lists the categories, including Others.']]]),b=doc([[[160,'Independent observations differ. Table 1 lists the categories, including Others.']]]);
 addLink(a,'table.3','3');addLink(b,'table.1','1');b.links[0].x+=3.6;b.links[0].w+=1;
 // Keep a little overlap despite a shifted center, as in a multi-glyph run.
 const precise=(r,l,h,d)=>{const m=locate(r,l,h,d)[0];if(r.text===b.rows[0].text&&r.text.slice(l,h)==='1')m[3]+=1;return [m];};
 const source=['Independent observations differ. Table~\\ref{tag:taxonomy} lists the categories, including Others.'];
 assert.deepEqual(compareText(a,b,precise,{before:sourceGuide(source),after:sourceGuide(source)}),[]);
});
test('a short stable section title splits a very long section replacement from the text after it',()=>{
 const prose='The former explanatory material is intentionally very lengthy. '.repeat(40);
 const a=doc([[[148,prose],[385,'2.3. Data Challenges'],[420,'Combining the sources introduced earlier with the new material.']]]);
 const b=doc([[[148,'∑ k = n + 1'],[248,'2.2. Data Challenges'],[280,'Combining records from different sources with the new material.']]]);
 const source=['\\subsection{Data Challenges}'];
 const diff=cmp(a,b,source,source);
 assert.equal(diff.length,2);assert.ok(diff[0].old.length>1500);assert.equal(diff[0].new,'∑ k = n + 1');
 assert.ok(!diff.some(e=>(e.old+e.new).includes('Data Challenges')));
});
test('when no word fits any equation sliver, show Full Text rather than broken word fragments',()=>{
 const old='Complicated continuous wording cannot fit into the superscript boxes.';
 const boxes=[[1,80,92,8,10,4],[1,90,105,8,10,4],[1,90,119,10,10,4]];
 const parts=distributeOldText(old,boxes,s=>Array.from(s).length*.56);
 assert.deepEqual([...parts.values()].map(r=>r.text),[tr('More')]);
});
