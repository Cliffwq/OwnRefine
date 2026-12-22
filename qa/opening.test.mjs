import test from 'node:test';
import assert from 'node:assert/strict';

test('direct private opening begins once and the application consumes the same request',async()=>{
 const fetchBefore=globalThis.fetch,locationBefore=globalThis.location;
 const id='12345678-1234-4abc-8def-1234567890ab',route='/api/projects/'+id+'/open';
 const calls=[];
 try{
  globalThis.fetch=async (path,option)=>{calls.push([path,option]);return new Response('{"fixture":true}')};
  globalThis.location=new URL('https://same-origin-fixture.test/?project='+id);
  const {takeOpening,openingUrl}=await import('../client/opening.mjs?fixture=direct');
  assert.equal(openingUrl(id),route);
  assert.deepEqual(calls,[[route,{cache:'no-store',credentials:'same-origin'}]]);
  assert.equal(takeOpening(route,false),null);
  assert.equal(takeOpening(openingUrl(id,'chapter.tex'),true),null);
  const r=await takeOpening(route,true);
  assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.text),{fixture:true});
  assert.ok(r.request<=r.headerAt&&r.headerAt<=r.downloadedAt);
  assert.equal(takeOpening(route,true),null);
  assert.equal(calls.length,1);
  globalThis.location=new URL('https://same-origin-fixture.test/');
  await import('../client/opening.mjs?fixture=portal');
  globalThis.location=new URL('https://same-origin-fixture.test/?project=../../other');
  await import('../client/opening.mjs?fixture=nonproject');
  assert.equal(calls.length,1);
 }finally{globalThis.fetch=fetchBefore;if(locationBefore)globalThis.location=locationBefore;else delete globalThis.location;}
});
