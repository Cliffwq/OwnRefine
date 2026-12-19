// Optional browser smoke: npm run build, install Playwright locally, then
// CHROMIUM_PATH=/path/to/chromium node --test qa/pdf-links-smoke.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import worker from '../dist/server/index.js';
import {fixture} from './fixture-db.mjs';

function pdf(){
 const stream='BT /F1 16 Tf 72 690 Td (Named destination) Tj 0 -36 Td (External link) Tj 0 -36 Td (Explicit destination) Tj 0 -36 Td (Unsafe link) Tj ET';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R /Dests << /chapter [5 0 R /XYZ 72 680 null] >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
  ...[true,false,false].map(links=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R '+(links?'/Annots [8 0 R 9 0 R 10 0 R 11 0 R] ':'')+'>>'),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream',
  '<< /Subtype /Link /Type /Annot /Rect [72 687 205 706] /Border [0 0 0] /Dest /chapter >>',
  '<< /Subtype /Link /Type /Annot /Rect [72 651 162 670] /Border [0 0 0] /A << /S /URI /URI (https://example.test/) >> >>',
  '<< /Subtype /Link /Type /Annot /Rect [72 615 230 634] /Border [0 0 0] /Dest [4 0 R /FitH 680] >>',
  '<< /Subtype /Link /Type /Annot /Rect [72 579 162 598] /Border [0 0 0] /A << /S /URI /URI (javascript:alert\(1\)) >> >>'
 ];
 let data='%PDF-1.4\n';
 const offsets=objects.map((obj,i)=>{const start=data.length;data+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';return start});
 return Buffer.from(data+'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF\n');
}
const ok=async r=>{r=await r;assert.ok(r.ok,await r.clone().text());return r.json()};
test('actual reader: named/explicit destinations, external tab, drag selection, zoom, dark theme and overlapping revision',{timeout:45000},async t=>{
 const f=await fixture(t,{worker,browserOwner:true});
 const {project}=await ok(f.json('/api/projects',{title:'Synthetic links'})),base='/api/projects/'+project.id;
 await ok(f.req(base+'/file?path=main.tex',{method:'PUT',body:'Synthetic source',headers:{'If-None-Match':'*'}}));
 await ok(f.req(base,{method:'PATCH',body:JSON.stringify({main:'main.tex'})}));
 const {project:current}=await ok(f.req(base));
 const form=new FormData();
 form.set('path','main.tex');form.set('sourceVersion',String(current.sourceVersion));
 form.set('pdf',new Blob([pdf()],{type:'application/pdf'}),'synthetic.pdf');
 form.set('meta',JSON.stringify({prev:true,prevCount:3,pages:Array(3).fill([612,792]),toc:[],figures:[],warnings:[],duration:1,passes:2,diff:[{old:'Prior wording',new:'Explicit destination',kind:'replace',marks:[[1,72,158,158,19,0,'Prior wording']]}]}));
 await ok(f.req(base+'/proof',{method:'POST',body:form}));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});
 t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:1100,height:1000}});
 await context.route('https://example.test/**',r=>r.fulfill({body:'Synthetic external destination',contentType:'text/plain'}));
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(f.origin+'/?project='+project.id);
 const links=page.locator('#page-1 .pdf-link');
 await links.first().waitFor();
 assert.equal(await links.count(),3);
 assert.equal(await links.first().evaluate(a=>getComputedStyle(a).cursor),'pointer');
 assert.equal(await links.first().evaluate(a=>getComputedStyle(a).backgroundColor),'rgba(0, 0, 0, 0)');
 const reveal=async n=>{
  await page.locator('#number').fill(String(n));await page.locator('#number').press('Enter');
  await page.locator('#page-'+n+'.ready .textLayer span').first().waitFor();
 };
 // Drag from link text without following it, then open the annotation composer.
 const box=await links.first().boundingBox();
 await page.mouse.move(box.x+3,box.y+box.height/2);await page.mouse.down();
 await page.mouse.move(box.x+box.width-5,box.y+box.height/2,{steps:10});await page.mouse.up();
 assert.match(await page.evaluate(()=>getSelection().toString()),/Named destina/);
 assert.equal(await page.locator('#number').inputValue(),'1');
 await page.locator('#annotateQuote').click();
 await page.locator('#annotationDialog[open]').waitFor();
 await page.locator('#annotationText').fill('Synthetic note');
 await page.locator('#saveAnnotation').click();
 await page.locator('#annotationDialog[open]').waitFor({state:'hidden'});
 await page.locator('.annot-main').click();
 await page.locator('#page-1 .annotation-mark').waitFor({state:'visible'});
 await page.evaluate(()=>getSelection().removeAllRanges());
 // Follow PDF named destination and return to its source.
 await links.first().click();
 await page.waitForFunction(()=>document.querySelector('#number').value==='3');
 await reveal(1);
 const popupPromise=page.waitForEvent('popup');
 await links.nth(1).click();
 const popup=await popupPromise;
 await popup.waitForLoadState();
 assert.equal(popup.url(),'https://example.test/');
 assert.equal(await popup.evaluate(()=>window.opener),null);
 await popup.close();
 // Dark mode is a canvas filter, not a link restyle. Zoom recreates hotspots.
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 const relative=await links.first().evaluate(a=>a.style.left);
 await page.locator('.zoom .choice-trigger').click();
 await page.getByRole('option',{name:'150%',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#page-1')?.offsetWidth===1224&&document.querySelector('#page-1 .pdf-link'));
 assert.equal(await links.first().evaluate(a=>a.style.left),relative);
 assert.notEqual(await page.locator('#page-1 canvas').first().evaluate(c=>getComputedStyle(c).filter),'none');
 // The mark keeps ordinary click behavior; Ctrl+click follows its PDF link.
 const mark=page.locator('#page-1 .mark');
 await mark.waitFor({state:'visible'});
 await mark.click();
 assert.equal(await page.locator('#tab-diff').getAttribute('aria-pressed'),'true');
 await mark.click({modifiers:['Control']});
 await page.waitForFunction(()=>document.querySelector('#number').value==='2');
 assert.equal(await page.locator('#zoom').inputValue(),'1.5');
 await reveal(1);
 await page.locator('#mode').click();
 await links.nth(2).focus();
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>document.querySelector('#number').value==='2');
 assert.deepEqual(errors,[]);
});
