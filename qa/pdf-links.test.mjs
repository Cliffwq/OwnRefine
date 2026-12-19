import test from 'node:test';
import assert from 'node:assert/strict';
import {externalPdfUrl,pdfLinkHotspots,resolvePdfDestination} from '../client/pdf-links.mjs';
// A cropped PDF page, with the same coordinate convention as PDF.js.
function makeViewport(scale=2,rotation=0){
 const point=(x,y)=>rotation===90?[(y-30)*scale,(x-20)*scale]:[(x-20)*scale,(330-y)*scale];
 return {width:(rotation===90?300:200)*scale,height:(rotation===90?200:300)*scale,
  convertToViewportPoint:point,convertToViewportRectangle:([x,y,r,b])=>[...point(x,y),...point(r,b)],
  clone:({scale:s=scale,rotation:r=rotation}={})=>makeViewport(s,r)};
}
const viewport=makeViewport();
test('links keep PDF coordinates at any reader zoom and ignore unsafe actions',()=>{
 const annotations=[
  {subtype:'Link',rect:[30,300,70,320],dest:'section.2'},
  {subtype:'Link',rect:[30,270,70,290],url:'https://example.test/paper'},
  {subtype:'Link',rect:[30,270,70,290],unsafeUrl:'javascript:alert(1)'},
  {subtype:'Link',rect:[30,270,70,290],url:'file:///tmp/a'},
  {subtype:'Text',rect:[30,270,70,290],url:'https://example.test'},
  {subtype:'Link',rect:[0,0,10,10],dest:'off-page'},
  {subtype:'Link',rect:[20,300,20,320],dest:'empty'},
  {subtype:'Link',rect:[NaN,300,20,320],dest:'invalid'},
 ];
 const links=pdfLinkHotspots(annotations,viewport);
 assert.equal(links.length,2);
 assert.deepEqual(links[0].rect,[.05,1/30,.2,1/15]);
 assert.equal(links[1].url,'https://example.test/paper');
 assert.deepEqual(pdfLinkHotspots(annotations,viewport.clone({scale:4})),links);
 const rotated=viewport.clone({rotation:90});
 assert.deepEqual(pdfLinkHotspots(annotations,rotated)[0].rect,[.9,.05,1/15,.2]);
 assert.equal(externalPdfUrl('javascript:alert(1)'),null);
 assert.equal(externalPdfUrl('data:text/html,hello'),null);
 assert.equal(externalPdfUrl('/different-page'),null);
 assert.equal(externalPdfUrl('mailto:test@example.test'),'mailto:test@example.test');
});
test('named and explicit destinations resolve with page offsets and current zoom',async()=>{
 const ref={num:4,gen:0};
 const doc={numPages:3,getDestination:async key=>key==='section.2'?[ref,{name:'XYZ'},70,230,null]:null,getPageIndex:async()=>2,getPage:async()=>({view:[20,30,220,330],getViewport:()=>viewport.clone({scale:1})})};
 assert.deepEqual(await resolvePdfDestination(doc,'section.2'),{page:3,x:50,y:100});
 assert.deepEqual(await resolvePdfDestination(doc,[1,{name:'Fit'}]),{page:2,x:null,y:0});
 assert.deepEqual(await resolvePdfDestination(doc,[1,{name:'FitH'},230]),{page:2,x:null,y:100});
 assert.deepEqual(await resolvePdfDestination(doc,[1,{name:'FitR'},40,100,70,200]),{page:2,x:20,y:130});
 assert.equal(await resolvePdfDestination(doc,'missing'),null);
 assert.equal(await resolvePdfDestination(doc,[99,{name:'Fit'}]),null);
 assert.equal(await resolvePdfDestination(doc,[0,{name:'Unknown'}]),null);
});
