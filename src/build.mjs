import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const selfHosted=process.argv[2]==='--self-hosted';
if(process.argv.length>(selfHosted?3:2))throw Error('Usage: node src/build.mjs [--self-hosted]');
const entry=fs.readFileSync('src/entry.mjs','utf8');
const modules=['client/review-patch.mjs','src/annotations.mjs','src/tex-package-presets.mjs','src/api.mjs'].map(file=>
 fs.readFileSync(file,'utf8')
   .replace(/^import \{(?:presetTexArchive|reviseText|handleAnnotations,decodeProofState,compiledPdfShape(?:,historicalProofFiles,scheduleProofRetention,deletePrivateProject)?)\} from ['"][^'"]+['"];\r?\n/gm,'')
   .replace(/^export (?=(?:async )?function\s)/gm,''));
const api=modules.join('\n');
if(/^(?:import|export) /m.test(api))throw new Error('Unexpected source module declarations');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8','.pfb':'application/octet-stream','.ttf':'font/ttf','.icm':'application/octet-stream','.icc':'application/octet-stream','.bcmap':'application/octet-stream','.otf':'font/otf'};
const files={};
function walk(dir){
 for(const f of fs.readdirSync(dir,{withFileTypes:true})){
  const p=path.join(dir,f.name);
  if(f.isDirectory()){walk(p);continue}
  if(!f.isFile())throw new Error('Non-file in client distribution: '+p);
  const ext=path.extname(f.name),rel='/'+path.relative('client',p).split(path.sep).join('/');
  if(/\.(tex|bib|bst|cls|pdf|zip)$/i.test(rel))throw new Error('No project materials may be in the deploy source: '+rel);
  if(ext&&!Object.hasOwn(mime,ext))throw new Error('Unexpected client artifact: '+rel);
  files[rel]=[mime[ext]||'text/plain; charset=utf-8',zlib.gzipSync(fs.readFileSync(p),{level:9}).toString('base64')];
 }
}
walk('client');
if(selfHosted){
 const runner=fs.readFileSync('selfhost/browser-tex-engine.mjs');
 files['/tex-engine.mjs']=[mime['.mjs'],zlib.gzipSync(runner,{level:9}).toString('base64')];
}
const icon=fs.readFileSync('client/ownrefine-icon.svg').toString('base64');
const content='const MCP_ICON="data:image/svg+xml;base64,'+icon+'";\nconst ASSETS=Object.freeze('+JSON.stringify(files)+');\n'+api+'\n'+entry;
const output=selfHosted?'dist-selfhost':'dist';
fs.mkdirSync(path.join(output,'server'),{recursive:true});
if(!selfHosted&&fs.existsSync('.openai/hosting.json')){
 fs.mkdirSync('dist/.openai',{recursive:true});
 fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
}
fs.writeFileSync(path.join(output,'server/index.js'),content);
console.log('Worker / static application assets:',Object.keys(files).length, 'files;',Buffer.byteLength(content),'bytes; no project contents.');
