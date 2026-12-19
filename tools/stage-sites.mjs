import { execFileSync } from 'node:child_process';
import { existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync } from 'node:fs';
import { dirname,join,resolve } from 'node:path';

const [commit,siteDir,flag,...rest]=process.argv.slice(2);
if(!/^[a-f0-9]{40}$/.test(commit??'')||!siteDir||flag&&flag!=='--apply'||rest.length)
 throw Error('Usage: node tools/stage-sites.mjs <full-github-commit-sha> <native-site-checkout> [--apply]');
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:null,maxBuffer:32*1024*1024}).toString().trim();
const source=realpathSync(git(process.cwd(),'rev-parse','--show-toplevel'));
const target=realpathSync(resolve(siteDir));
if(source===target||realpathSync(git(target,'rev-parse','--show-toplevel'))!==target)
 throw Error('Use a separate, existing native Site checkout.');
if(git(source,'rev-parse',commit+'^{commit}')!==commit)throw Error('The canonical Git commit is not present locally.');
if(git(target,'status','--porcelain','--untracked-files=normal'))throw Error('The native Site checkout must start clean.');
const hosting=JSON.parse(readFileSync(join(target,'.openai','hosting.json'),'utf8'));
if(!/^appgprj_/.test(hosting.project_id??'')||hosting.d1!=='DB'||hosting.r2!=='BUCKET')
 throw Error('This checkout does not have the existing proof Site bindings.');
const roots=['client','drizzle','src/build.mjs','src/entry.mjs','src/api.mjs','src/tex-package-presets.mjs','src/annotations.mjs','package.json'];
const validPath=p=>p.split('/').every(x=>x&&x!=='.'&&x!=='..'&&!/[\0-\x1f\\]/.test(x));
const safeTarget=p=>{
 let dir=target;
 for(const piece of p.split('/')){
  dir=join(dir,piece);
  if(lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Managed source path uses a link: '+p);
 }
 return dir;
};
const listing=git(source,'ls-tree','-rz','--full-tree',commit,'--',...roots).split('\0').filter(Boolean);
const writes=new Map();
for(const entry of listing){
 const m=/^(100644|100755) blob [0-9a-f]{40}\t([^\0]+)$/.exec(entry);
 if(!m||!validPath(m[2]))throw Error('Unexpected entry in the selected canonical source.');
 const p=m[2];
 if(/\.(?:tex|bib|pdf|bst|cls|zip|sqlite3?|db|env)$/i.test(p))throw Error('Refusing to copy project data into Sites: '+p);
 if(p.startsWith('drizzle/')&&!/^drizzle\/\d{4}_[a-z_]+\.sql$/.test(p))throw Error('Unexpected migration file: '+p);
 const body=execFileSync('git',['show',commit+':'+p],{cwd:source,maxBuffer:8*1024*1024});
 writes.set(p,body);
}
for(const p of ['client/index.html','client/tex-engine.mjs','src/entry.mjs','src/build.mjs','drizzle/0000_proof.sql'])
 if(!writes.has(p))throw Error('Incomplete or incompatible canonical source: '+p);
const existing=git(target,'ls-files','-z','--',...roots).split('\0').filter(Boolean);
for(const p of existing.filter(x=>x.startsWith('drizzle/'))){
 if(!writes.has(p)||!writes.get(p).equals(readFileSync(safeTarget(p))))
  throw Error('Never remove or rewrite a previously deployed database migration: '+p);
}
const obsolete=existing.filter(p=>!writes.has(p));
if(obsolete.some(p=>!p.startsWith('client/')))throw Error('Refusing to remove non-client Site files.');
for(const p of [...writes.keys(),...obsolete,'SITES_SOURCE_COMMIT'])safeTarget(p);
const modified=Array.from(writes).filter(([p,blob])=>!existsSync(safeTarget(p))||!blob.equals(readFileSync(safeTarget(p))));
console.log(JSON.stringify({canonicalCommit:commit, managedFiles:writes.size, updates:modified.map(([k])=>k), obsoleteClientFiles:obsolete, applied:flag==='--apply'},null,2));
if(flag==='--apply'){
 for(const [p,blob] of modified){
  const dest=safeTarget(p);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,blob);
 }
 for(const p of obsolete)rmSync(safeTarget(p));
 writeFileSync(safeTarget('SITES_SOURCE_COMMIT'),commit+'\n');
}

