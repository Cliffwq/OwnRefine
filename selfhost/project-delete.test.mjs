import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openData} from './data.mjs';
import {deletePrivateProject} from '../src/annotations.mjs';
test('local SQLite and file storage permanently delete one project and preserve another',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ownrefine-delete-')), data=openData(root);
 t.after(async()=>{data.close();await rm(root,{recursive:true,force:true})});
 const p=crypto.randomUUID(),q=crypto.randomUUID(),owner='private-site-owner';
 for(const [id,title] of [[p,'Delete'],[q,'Keep']]){
  await data.DB.prepare('INSERT INTO projects(id,owner,title,updated,created) VALUES(?,?,?,?,?)').bind(id,owner,title,0,0).run();
  const key='projects/'+id+'/files/'+crypto.randomUUID();
  await data.BUCKET.put(key,'private source');
  await data.DB.prepare('INSERT INTO files(project,path,key,bytes,etag,updated) VALUES(?,?,?,?,?,?)').bind(id,'main.tex',key,14,'v',0).run();
 }
 const env={DB:data.DB,BUCKET:data.BUCKET};
 await assert.rejects(deletePrivateProject(env,p,'Wrong',owner));
 const result=await deletePrivateProject(env,p,'Delete',owner);
 assert.equal(result.deleted,true);assert.equal(result.objects_deleted,1);
 assert.equal((await data.BUCKET.list({prefix:'projects/'+p+'/'})).objects.length,0);
 assert.equal((await data.BUCKET.list({prefix:'projects/'+q+'/'})).objects.length,1);
 assert.deepEqual((await data.DB.prepare('SELECT id FROM projects').all()).results.map(r=>r.id),[q]);
});
