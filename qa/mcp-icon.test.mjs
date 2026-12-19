import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture} from './fixture-db.mjs';

test('discovery and initialization embed the exact OwnRefine SVG without a network request',async t=>{
 const f=await fixture(t);
 const rpc=async(method,params={})=>(await (await f.rpc(method,params)).json()).result;
 const discovery=await rpc('server/discover');
 const info=discovery._meta['io.modelcontextprotocol/serverInfo'];
 const init=await rpc('initialize',{protocolVersion:'2025-06-18'});
 assert.deepEqual(init.serverInfo,info);
 assert.equal(info.name,'ownrefine');
 const svg=readFileSync(new URL('../client/ownrefine-icon.svg',import.meta.url));
 assert.deepEqual(info.icons,[{
  src:'data:image/svg+xml;base64,'+svg.toString('base64'),mimeType:'image/svg+xml',sizes:['any']
 }]);
});
