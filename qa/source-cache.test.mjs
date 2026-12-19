import test from 'node:test';
import assert from 'node:assert/strict';
import {createSourceCache} from '../client/source-cache.mjs';

test('unchanged project image bytes are reused, changed source and different project reload',async()=>{
 const cache=createSourceCache(),enc=new TextEncoder(),calls=[];
 const load=name=>async()=>{calls.push(name);return enc.encode(name);};
 const file={path:'figures/plot.pdf',etag:'v1'};
 const first=await cache.get('project-A',file,load('first'));
 assert.strictEqual(await cache.get('project-A',{...file},load('same file')),first);
 assert.notStrictEqual(await cache.get('project-A',{...file,etag:'v2'},load('changed')),first);
 assert.notStrictEqual(await cache.get('project-B',file,load('isolated project')),first);
 assert.deepEqual(calls,['first','changed','isolated project']);
});

test('checks competing fetches, rejects stale errors, and bounds browser memory',async()=>{
 const cache=createSourceCache(4,2),file=(path,etag='r')=>({path,etag});
 let resolve, requests=0;
 const a=cache.get('p',file('a'),()=>{requests++;return new Promise(r=>resolve=r);});
 const again=cache.get('p',file('a'),()=>{requests++;return Uint8Array.of(2);});
 resolve(Uint8Array.of(1,1));assert.strictEqual(await a,await again);assert.equal(requests,1);
 await assert.rejects(cache.get('p',file('b'),()=>Promise.reject(Error('bad version'))),/bad version/);
 await cache.get('p',file('b'),()=>Promise.resolve(Uint8Array.of(2,2)));
 await cache.get('p',file('c'),()=>Promise.resolve(Uint8Array.of(3,3)));
 await cache.get('p',file('a'),()=>Promise.resolve(Uint8Array.of(++requests)));
 assert.equal(requests,2);
 for(let i=0;i<2;i++)await cache.get('p',file('too-big'),()=>Promise.resolve(new Uint8Array(5+requests++)));
 assert.equal(requests,4);
});
