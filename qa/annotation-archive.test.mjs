import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture-db.mjs';
const key=n=>n.toString(16).padStart(8,'0')+'-0123-4567-890a-abcdef012345';
const path='sections/résultats.tex';
async function seed(t){
 const f=await fixture(t);
 const {project:{id}}=await (await f.json('/api/projects',{title:'Synthetic archive'})).json();
 const base='/api/projects/'+id+'/annotations';
 const proof=f.sql.prepare('INSERT INTO proofs(id,project,path,sourceVersion,bytes,updated) VALUES(?,?,?,?,?,?)');
 const batch=f.sql.prepare('INSERT INTO annotation_batches(id,project,path,status,notes,created,updated,baseProof,resultProof,plan,error) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 proof.run(key(90),id,path,0,0,850);
 function add(n,{when=1000,created=901,deleted=false,draft=false,file=path,legacy=false}={}){
   if(!draft&&!legacy)proof.run(key(n+100),id,file,n,0,when);
   const note={id:key(n+500),quote:'Original quote '+n,proof:key(90),text:'Visible note '+n,rects:[[1,0,0,.1,.1]],first:1,last:1};
   const dead={id:key(n+600),text:'REMOVED SENTINEL',deleted:true};
   batch.run(key(n),id,file,draft?'draft':'applied',JSON.stringify(deleted?[dead]:[note,dead]),created,4000+n,key(90),legacy||draft?null:key(n+100),'PRIVATE PROPOSAL','PRIVATE ERROR');
 }
 const archive=(cursor,which=path,as='owner')=>{
   const p=new URLSearchParams({path:which});if(cursor!==undefined)p.set('before',cursor);
   return f.req(base+'/archive?'+p,{as});
 };
 return {f,id,base,add,archive};
}
const read=async res=>{const x=await res,raw=await x.text();assert.equal(x.status,200,raw);return JSON.parse(raw)};
test('archive uses immutable application order with stable tie paging, excludes deleted and draft',async t=>{
 const a=await seed(t);
 for(let n=1;n<=25;n++)a.add(n,{deleted:n===18});
 a.add(26,{created:995,legacy:true});a.add(27,{when:1001});a.add(28,{draft:true});a.add(30,{file:'other.tex'});
 const first=await read(a.archive());
 assert.equal(first.batches.length,12);assert.equal(first.batches[0].id,key(27));assert.equal(first.batches[0].appliedAt,1001);assert.ok(first.next);
 const row=first.batches[1];assert.equal(row.id,key(25));assert.equal(row.baseProof,key(90));assert.equal(row.resultProof,key(125));assert.equal(row.notes[0].quote,'Original quote 25');
 assert.equal(row.count,2);assert.equal(row.notes.length,1);assert.doesNotMatch(JSON.stringify(first),/REMOVED SENTINEL|PRIVATE/);
 // Edit a not-yet-returned row and delete another one between independent reads.
 const edit=a.f.sql.prepare('UPDATE annotation_batches SET updated=?,notes=? WHERE id=?');
 edit.run(200000,JSON.stringify([{id:key(501),text:'Edited after page one',proof:key(90),quote:'Original quote 1'}]),key(1));
 edit.run(200001,JSON.stringify([{id:key(601),text:'REMOVED SENTINEL',deleted:true}]),key(2));
 const second=await read(a.archive(first.next)),third=await read(a.archive(second.next));
 const actual=[...first.batches,...second.batches,...third.batches];
 const expected=[27,...Array.from({length:25},(_,i)=>25-i).filter(n=>n!==2&&n!==18),26].map(key);
 assert.deepEqual(actual.map(x=>x.id),expected);
 assert.equal(actual.find(x=>x.id===key(1)).notes[0].text,'Edited after page one');
 assert.equal(actual.at(-1).appliedAt,995);assert.equal(third.next,null);
 const detail=(await read(a.f.req(a.base+'/'+row.id))).batch;
 assert.deepEqual(detail.notes,row.notes);
 assert.deepEqual(await read(a.f.req(a.base+'/'+row.id+'/notes')),{batch:detail});
 assert.equal((await a.archive(first.next,'other.tex')).status,400);
 assert.equal((await a.archive('invalid!')).status,400);
 assert.equal((await a.archive(undefined,path,'none')).status,403);
 assert.equal((await a.archive(undefined,path,'other')).status,403);
});
test('empty and tombstone-only archives have no pages or content',async t=>{
 const a=await seed(t);
 for(let n=1;n<=35;n++)a.add(n,{deleted:true});
 assert.deepEqual(await read(a.archive()),{batches:[],next:null});
 const detail=(await read(a.f.req(a.base+'/'+key(10)))).batch;
 assert.equal(detail.count,1);assert.deepEqual(detail.notes,[]);
});
