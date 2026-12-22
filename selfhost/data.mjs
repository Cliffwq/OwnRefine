import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// The hosted and self-hosted app share SQL, migrations, and atomic batches.
export function openData(path) {
 const root=resolve(path);
 mkdirSync(root,{recursive:true,mode:0o700});
 const sqlite=new DatabaseSync(join(root,'proof.sqlite3'));
 sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
 sqlite.exec('CREATE TABLE IF NOT EXISTS applied_migrations (id TEXT PRIMARY KEY)');
 const migrations=new URL('../drizzle/',import.meta.url);
 for(const file of readdirSync(migrations).filter(x=>/^\d{4}_[a-z_]+\.sql$/.test(x)).sort()){
  sqlite.exec('BEGIN IMMEDIATE');
  try{
   if(!sqlite.prepare('SELECT 1 FROM applied_migrations WHERE id=?').get(file)){
    sqlite.exec(readFileSync(new URL(file,migrations),'utf8'));
    sqlite.prepare('INSERT INTO applied_migrations VALUES (?)').run(file);
   }
   sqlite.exec('COMMIT');
  }catch(e){sqlite.exec('ROLLBACK');sqlite.close();throw e}
 }
 const pending=new WeakMap();
 const DB={
  prepare(sql){
   function bind(...params){
    const stmt=sqlite.prepare(sql);
    const normalized=params.map(v=>v===undefined?null:v);
    const exec=()=>({success:true,meta:{changes:Number(stmt.run(...normalized).changes)}});
    const bound={
     first:async()=>stmt.get(...normalized)??null,
     all:async()=>({success:true,results:stmt.all(...normalized)}),
     run:async()=>exec(),
    };
    pending.set(bound,exec);return bound;
   }
   return {bind,first:()=>bind().first(),all:()=>bind().all(),run:()=>bind().run()};
  },
  async batch(commands){
   sqlite.exec('BEGIN IMMEDIATE');
   try{
    const out=commands.map(c=>{
     if(!pending.has(c))throw Error('Invalid database command');
     return pending.get(c)();
    });
    sqlite.exec('COMMIT');return out;
   }catch(e){sqlite.exec('ROLLBACK');throw e}
  },
 };
 const rootObjects=join(root,'objects');
 const local=(key)=>{
  if(typeof key!=='string'||key.length>500||!key.startsWith('projects/')||
   key.split('/').some(x=>!x||x==='.'||x==='..'||!/^[A-Za-z0-9_.-]+$/.test(x)))throw Error('Invalid storage object');
  return join(rootObjects,key);
 };
 async function info(key){
  const p=local(key);
  try{const s=await stat(p);return s.isFile()?{p,size:s.size}:null}
  catch(e){if(e.code==='ENOENT')return null;throw e}
 }
 const BUCKET={
  async head(key){
   if(key.startsWith('runtime/'))return null;
   const got=await info(key);return got&&{size:got.size};
  },
  async get(key){
   const got=await info(key);if(!got)return null;
   return {size:got.size,body:Readable.toWeb(createReadStream(got.p))};
  },
  async put(key,value){
   const p=local(key), tmp=p+'.part-'+randomUUID();
   await mkdir(dirname(p),{recursive:true,mode:0o700});
   try{
    if(value instanceof ReadableStream)await pipeline(Readable.fromWeb(value),createWriteStream(tmp,{flags:'wx',mode:0o600,flush:true}));
    else await writeFile(tmp,value instanceof ArrayBuffer?new Uint8Array(value):value,{flag:'wx',mode:0o600,flush:true});
    const size=(await stat(tmp)).size;
    await rename(tmp,p);return {size};
   }finally{await rm(tmp,{force:true}).catch(()=>{})}
  },
  async list({prefix,limit=1000}){
   // Independent deployments do not expose the MCP staging API.
   if(/^import-staging\/[a-f0-9-]{36}\/$/.test(prefix))return {objects:[],truncated:false};
   if(!/^projects\/[a-f0-9-]{36}\/$/.test(prefix))throw Error('Invalid storage prefix');
   const start=local(prefix.slice(0,-1)),objects=[];
   async function walk(dir,key){
    let entries;
    try{entries=await readdir(dir,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return;throw e}
    for(const entry of entries){
     const k=key+entry.name,p=local(k);
     if(entry.isDirectory())await walk(p,k+'/');
     else if(entry.isFile())objects.push({key:k});
     else throw Error('Unexpected storage object');
     if(objects.length>limit)return;
    }
   }
   await walk(start,prefix);
   return {objects:objects.slice(0,limit),truncated:objects.length>limit};
  },
  async delete(key){
   if(Array.isArray(key)){for(const k of key)await rm(local(k),{force:true});return}
   await rm(local(key),{force:true})
  },
 };
 return {DB,BUCKET,close:()=>sqlite.close()};
}

