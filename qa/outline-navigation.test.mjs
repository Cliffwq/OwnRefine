import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyOutline,closestPreceding,extractOutline,missingTexDestinations} from '../client/outline-navigation.mjs';

const pages=Array.from({length:29},()=>[612,792]);
const intro=[1,'Introduction',1,80], ai=[1,'AI at the OR/OM Boundary',23,100],
 sub=[2,'Application Topics Referencing AI Research',24,120], gen=[2,'The Entry of Generative AI',26,140],
 conclusion=[1,'Conclusions',28,100], ghost=[1,'Construction of Our Database.',1,0], manual=[1,'Back to introduction',1,80];
const at=r=>1000*r[2]+r[3];
test('cached 29-page proof: a trailing target at page one is not a sixth chapter or a scroll candidate',()=>{
 const cached=[intro,ai,sub,gen,conclusion,ghost,manual];
 const plan=classifyOutline(cached,pages);
 assert.deepEqual(plan.sections,[intro,ai,sub,gen,conclusion]);assert.deepEqual(plan.links,[ghost,manual]);
 assert.equal(closestPreceding(plan.sections,24150,at),sub);
 assert.equal(closestPreceding(plan.sections,23500,at),ai);
 assert.equal(closestPreceding(plan.sections,26500,at),gen);
 assert.equal(closestPreceding(plan.sections,28120,at),conclusion);
 assert.equal(closestPreceding(plan.sections,1150,at),intro);
 assert.equal(closestPreceding(cached,24150,at),sub,'never let DOM order override physical position, even when all original links are present');
});
test('genuine page-one sections, identical titles and multiple anchors on the same page stay navigable',()=>{
 const a=[1,'Repeated title',1,0], b=[2,'First subsection',1,55], c=[2,'Second subsection',1,90], d=[1,'Repeated title',3,0];
 const result=classifyOutline([a,b,c,d],pages);
 assert.deepEqual(result.links,[]);assert.deepEqual(result.sections,[a,b,c,d]);
 assert.equal(closestPreceding(result.sections,1062,at),b);
 assert.equal(closestPreceding([d,c,b,a],1090,at),c,'same-page selection uses height, not iteration order');
 assert.equal(closestPreceding(result.sections,3100,at),d);
 assert.equal(closestPreceding(result.sections,999,at),null);
});
test('only finite, in-range physical targets may participate in progress tracking',()=>{
 const invalid=[[1,'Out of range',30,0],[1,'Not a number',1,NaN],[1,'Missing page',0,0],null,[1,'',1,50]];
 assert.deepEqual(classifyOutline([intro,...invalid],pages),{sections:[intro],links:[]});
});
test('only the exact named, first-page Fit fallback confirmed by final pdfTeX log is removed, children survive',async()=>{
 const p=[{height:792,viewBox:[0,0,612,792],convertToViewportPoint:(x,y)=>[x,792-y]}];
 const nodes=[{title:'Page one',dest:'good',items:[]},{title:'Stale',dest:'x',items:[{title:'A valid child',dest:'child',items:[]}]},
 {title:'A valid return',dest:'return',items:[]},{title:'Past page',dest:[4,{name:'Fit'}],items:[]}];
 const byName={good:[0,{name:'Fit'}],x:[0,{name:'Fit'}],child:[0,{name:'FitH'},600],return:[0,{name:'XYZ'},60,720,null]};
 const doc={getOutline:async()=>nodes,getDestination:async k=>byName[k]};
 const log='pdfTeX warning (dest): name{x} has been referenced but does not ex\nist, replaced by a fixed one\n';
 const missing=missingTexDestinations(log);assert.deepEqual([...missing],['x']);
 const expected=[[1,'Page one',1,0],[1,'A valid child',1,192],[1,'A valid return',1,72]];
 assert.deepEqual(await extractOutline(doc,p,missing),expected);
 assert.equal((await extractOutline(doc,p,new Set(['x','return']))).at(-1)[1],'A valid return','even a previous warning does not erase a precise current target');
 assert.equal((await extractOutline(doc,p))[1][1],'Stale','no guess that every page-wide target is broken');
});

test('an author’s early shortcut to a future page does not demote the main document',()=>{
 const future=[1,'Jump to conclusion',28,100], other=[1,'Data',8,50];
 const result=classifyOutline([future,intro,other,ai,sub,gen,conclusion],pages);
 assert.deepEqual(result.links,[future]);assert.deepEqual(result.sections,[intro,other,ai,sub,gen,conclusion]);
});

test('many trailing shortcuts to one page do not outweigh genuine chapters spread through the paper',()=>{
 const links=Array.from({length:30},(_,i)=>[2,'Return '+i,1,0]);
 const real=[intro,ai,sub,gen,conclusion];
 const result=classifyOutline([...real,...links],pages);
 assert.deepEqual(result.sections,real);assert.deepEqual(result.links,links);
});
