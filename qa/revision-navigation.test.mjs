import test from 'node:test';
import assert from 'node:assert/strict';
import {indexRevision,createRevisionCursor,revisionScrollLeft} from '../client/revision-navigation.mjs';

const sizes=Array.from({length:6},()=>[612,792]);
const rect=(p,y,x=72,w=125,h=12)=>[p,x,y,w,h,10];
const asset=(p,y,path='figures/plot.pdf')=>({p,x:145,y,w:275,h:190,path});
const edit=(kind,...marks)=>({kind,marks});

test('text, formatting, deletion and multiple uses of an attachment each count and sort by place in the PDF',()=>{
 const reported=indexRevision([
  edit('replace',rect(3,80),rect(2,125),rect(2,141)),
  edit('format',rect(2,106),rect(2,118)),
  edit('delete',rect(5,550,257,1.1)),
  edit('insert',rect(2,125,215)),
 ],[asset(4,100),asset(1,205),asset(4,100)],sizes);
 assert.deepEqual(reported.locations.map(({kind,rect:[page,x,y]})=>[kind,page,x,y]),[
  ['asset',1,145,205],['format',2,72,106],['replace',2,72,125],['insert',2,215,125],['asset',4,145,100],['delete',5,257,550],
 ]);
 assert.equal(reported.pages[1].marks.length,5);
 assert.equal(reported.pages[2].marks[0][0],'text-0');
 assert.equal(reported.pages[3].attachments.length,1,'exact duplicate of the same box is not another location');
});

test('locations are backed by actual visible geometry, including a sliver and the edge of a cropped page',()=>{
 const got=indexRevision([
  edit('insert',rect(9,120)),edit('insert',rect(1,-13,-40)),
  edit('delete',rect(1,6,607,.6)),edit('replace',rect(2,770,-15,49,25)),
  edit('format',rect(3,800)),edit('replace',rect(5,NaN)),
 ],[asset(7,90),asset(2,110,''),asset(5,200)],sizes);
 assert.deepEqual(got.locations.map(r=>[r.kind,r.rect]),[
  ['delete',[1,607,6,607.6-607,12]],['replace',[2,0,770,34,22]],['asset',[5,145,200,275,190]],
 ]);
 assert.equal(got.pages[5].marks.length,0);
});

test('opening, selecting, updating and cancelling a revision never jumps; only an explicit step or visit jumps',()=>{
 const {locations}=indexRevision([edit('replace',rect(2,340)),edit('delete',rect(5,196))],[asset(3,250)],sizes);
 const locs=locations.map(r=>r.id), states=[], jumps=[];
 const cursor=createRevisionCursor((target,i,n)=>states.push([target?.id,i,n]),target=>jumps.push(target.rect[0]));
 cursor.show(locations);
 assert.deepEqual(states.at(-1),[undefined,-1,3]);
 assert.deepEqual(jumps,[]);
 cursor.step(1);cursor.step(1);cursor.step(-1);cursor.step(-1);cursor.step(1);
 assert.deepEqual(jumps,[2,3,2,5,2]);
 assert.deepEqual(states.at(-1),[locs[0],0,3]);
 assert.equal(cursor.visit(locs[1]),true);
 assert.equal(cursor.visit('not-in-the-batch'),false);
 assert.deepEqual(jumps,[2,3,2,5,2,3]);
 cursor.show(locations,locs[1]);
 assert.equal(cursor.current().kind,'asset');
 assert.deepEqual(jumps,[2,3,2,5,2,3],'mark focus can be restored after asynchronous overlay repair without changing reading position');
 cursor.show([]);
 assert.deepEqual(states.at(-1),[undefined,-1,0]);
 assert.equal(cursor.step(1),false);
});

test('when an older PDF is opened, navigate only that revision’s locations and coordinates',()=>{
 const latest=indexRevision([edit('replace',rect(2,140)),edit('insert',rect(3,202))],[],sizes).locations;
 const older=indexRevision([edit('delete',rect(5,180)),edit('format',rect(6,92))],[asset(6,120)],sizes).locations;
 const jumps=[];
 const cursor=createRevisionCursor(()=>{},v=>jumps.push(v.rect));
 cursor.show(latest);
 cursor.step(1);
 cursor.show(older);
 assert.deepEqual(jumps,[[2,72,140,125,12]],'opening an archived proof does not jump to its first edit');
 cursor.step(-1);cursor.step(1);cursor.step(1);
 assert.deepEqual(jumps.slice(1),[[6,145,120,275,190],[5,72,180,125,12],[6,72,92,125,12]]);
 cursor.show(latest);
 assert.equal(cursor.current(),null);
 assert.equal(jumps.length,4,'returning to the latest proof does not jump either');
});

test('a zoomed-in jump reveals an offscreen spot horizontally without moving an already visible spot',()=>{
 assert.equal(revisionScrollLeft(120,450,12,2,72,125,800),120);
 assert.equal(revisionScrollLeft(120,450,12,2,460,40,800),747);
 assert.equal(revisionScrollLeft(220,450,12,2,5,2,800),0);
 assert.equal(revisionScrollLeft(0,320,0,3,540,72,1516),1516);
 assert.equal(revisionScrollLeft(200,450,12,2,220,500,800),440);
});

import {annotationLocation} from '../client/revision-navigation.mjs';
import {sourceGuide,compareText} from '../client/text-revisions.mjs';

test('the archived selection follows a formatting-only edit across pages, not the first edit or the old page',()=>{
 const text='The office presents a unique set of original findings.';
 const items=[
   {...edit('replace',rect(1,100)),old:'other paragraph',new:'New words'},
   {...edit('format',rect(2,652),rect(3,75)),old:text,new:text},
   {...edit('format',rect(6,170)),old:'A different paragraph',new:'A different paragraph'}
 ];
 const {locations}=indexRevision(items,[asset(1,70)],sizes);
 const note={first:6,quote:' The oﬃce presents a unique set of ori-\nginal findings. ',rects:[[6,.12,.22,.66,.03]]};
 const target=annotationLocation(note,locations);
 assert.equal(target.id,'text-1');
 const jumps=[], cursor=createRevisionCursor(()=>{},x=>jumps.push(x.rect));
 cursor.show(locations);assert.equal(cursor.visit(target.id),true);
 assert.deepEqual(jumps,[[2,72,652,125,12]]);
 assert.equal(cursor.current(),target);
 assert.equal(annotationLocation({...note,quote:'unique set of original findings'},locations),target);
 assert.equal(annotationLocation({...note,quote:'Not in this revision'},locations),null);
 assert.equal(attachmentOnly(note),null);
 function attachmentOnly(n){return annotationLocation(n,indexRevision([],[asset(1,100)],sizes).locations)}
});

test('same words edited in two places: use old paper geometry, not order or new PDF distance',()=>{
 const t='repeated words', a={...edit('replace',rect(1,100)),old:t,new:'example one'},b={...edit('replace',rect(2,200)),old:t,new:'example two'};
 const {locations}=indexRevision([b,a],[],sizes);
 const aligned=[{...a,origin:[[5,.1,.2,.3,.02]]},{...b,origin:[[5,.1,.6,.3,.02]]}];
 const note={first:5,quote:t,rects:[[5,.09,.6,.31,.018]]};
 assert.equal(annotationLocation(note,locations),null);
 assert.equal(annotationLocation(note,locations,aligned).rect[0],2);
 assert.equal(annotationLocation(note,locations,aligned.map(i=>({...i,marks:[rect(3,103)]}))),null);
 assert.equal(annotationLocation({...note,quote:'repeated words',rects:[[5,.1,.2,.3,.02]]},locations,aligned).rect[0],1);
});

test('old glyph coordinates are only collected on demand; bold, replacement and insertion survive reflow',()=>{
 const text='Keywords preserve distinctive evidence along the design.';
 const old=text+' New research reveals patterns. A test works well.', next='\\textbf{'+text+'} Other research reveals patterns. A test still works well.';
 const doc=(p,lines)=>({pages:sizes,toc:[],rows:lines.map(([y,text])=>({p,x:72,y,h:12,gap:6,text}))});
 const prior=doc(6,[[102,text],[160,'New research reveals patterns.'],[190,'A test works well.']]);
 const current=doc(2,[[540,'Keywords preserve distinctive'],[558,'evidence along the design.'],[590,'Other research reveals patterns.'],[612,'A test still works well.']]);
 const locate=(r,i,j)=>[[r.p,r.x+i*4,r.y,4*(j-i),r.h,r.gap,'']];
 const compare=captureOrigins=>compareText(prior,current,locate,{before:sourceGuide([old]),after:sourceGuide([next]),captureOrigins});
 const rendered=compare(false), aligned=compare(true);
 assert.deepEqual(rendered,aligned.map(({origin,...edit})=>edit));
 assert.deepEqual(new Set(rendered.map(e=>e.kind)),new Set(['format','replace','insert']));
 assert.ok(aligned.every(e=>e.origin[0][0]===6));
 const {locations}=indexRevision(rendered,[],sizes);
 for(const [kind,y,quote] of [['format',102,text],['replace',160,'New'],['insert',190,'A test works well.']]){
  const target=annotationLocation({quote,rects:[[6,72/612,y/792,225/612,12/792]]},locations,aligned);
  assert.equal(target?.kind,kind);
  assert.equal(target.rect[0],2);
 }
});


test('a unique bold passage crossing a static block lands on green text, never a spurious late deletion',()=>{
 const text='This paragraph is in bold only in the revised edition.';
 function doc(before){
  const rows=[];
  for(let p=1;p<=9;p++){
   const add=(text,y)=>rows.push({p,x:75,y,h:13,gap:10,text});
   if(p===1)add('The first sentence '+(before?'was':'has been')+' edited.',231);
   if(p===(before?7:2))add(text,283);
   if(p===8)add('The last sentence '+(before?'was':'has been')+' edited.',369);
   if(p===4)add('The return-to-latest bookmark should stay on page four.',338);
  }
  return {rows,pages:Array(9).fill([612,792]),toc:[]};
 }
 const original=doc(true),after=doc(false),locate=(r,i,j)=>[[r.p,r.x+i*4,r.y,4*(j-i),r.h,r.gap,'']];
 const compare=captureOrigins=>compareText(original,after,locate,{before:sourceGuide([text]),after:sourceGuide(['\\textbf{'+text+'}']),captureOrigins});
 const note={quote:text,rects:[[7,75/612,283/792,303/612,13/792]]};
 const oldList=indexRevision(compare(false),[],original.pages).locations;
 assert.equal(annotationLocation(note,oldList),null,'defer conflicted old marks to alignment');
 const fixed=indexRevision(compare(true),[],original.pages).locations;
 assert.deepEqual(fixed.map(e=>[e.rect[0],e.kind]),[[1,'replace'],[2,'format'],[8,'replace']]);
 assert.equal(annotationLocation(note,fixed)?.rect[0],2);
});


test('a note spanning several edits lands on the first change, not the longest match',()=>{
 const items=['Short start','A much longer final fragment in the note'].map((old,i)=>({
  old,kind:'replace',marks:[rect(i+2,170)],origin:[[1,.1,.2+i*.1,.6,.02]]
 }));
 const note={quote:items.map(x=>x.old).join(' '),rects:items.map(x=>x.origin[0])};
 const list=indexRevision(items,[],sizes).locations;
 assert.equal(annotationLocation(note,list).rect[0],2);
 assert.equal(annotationLocation({...note,rects:[]},list).rect[0],2);
});

test('stored note IDs override quotes and select the earliest linked fragment',()=>{
 const locations=indexRevision([
  {...edit('replace',rect(3,20)),noteId:'a'},
  {...edit('replace',rect(1,20)),noteId:'b',old:'quote'},
  {...edit('replace',rect(2,20)),noteId:'a'},
  {...edit('replace',rect(1,40)),noteId:null,old:'ambiguous'}
 ],[],sizes).locations;
 assert.equal(annotationLocation({id:'a',quote:'quote'},locations).rect[0],2);
 assert.equal(annotationLocation({id:'c',quote:'quote'},locations),null);
 assert.equal(annotationLocation({id:'c',quote:'ambiguous'},locations),null);
});
