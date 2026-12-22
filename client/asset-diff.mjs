const normalPath=path=>{
 if(typeof path!=='string')return '';
 const out=[];
 for(const part of path.trim().replace(/^"|"$/g,'').split('/')){
  if(!part||part==='.')continue;
  if(part==='..'){if(!out.length)return '';out.pop()}else out.push(part);
 }
 return out.join('/').normalize('NFC');
};
const hex=b=>[...new Uint8Array(b)].map(n=>n.toString(16).padStart(2,'0')).join('');
export async function mapVisibleAssets(visible,files){
 const found=[], hashes=new Map(), absent=new Set();
 for(const raw of visible??[]){
  const path=normalPath(raw.path), {p,x,y,w,h}=raw;
  if(!path||!Object.hasOwn(files,path)){if(path)absent.add(path);continue}
  if(!Number.isInteger(p)||p<1||p>1000||![x,y,w,h].every(Number.isFinite)||w<=.1||h<=.1)continue;
  if(!hashes.has(path))hashes.set(path,hex(await crypto.subtle.digest('SHA-256',files[path])));
  if(found.length>=800)break;
  found.push({path,sha:hashes.get(path),p,x,y,w,h});
 }
 return {map:found,warning:absent.size?'Unmatched figures: '+absent.size+'. Changes to these figures are unmarked.':''};
}
export function diffVisibleAssets(previous,current){
 if(!Array.isArray(previous)||!Array.isArray(current))return [];
 const n=previous.length,m=current.length,stride=m+1,dp=new Uint16Array((n+1)*stride);
 for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--){
  const c=i*stride+j;
  dp[c]=previous[i].path===current[j].path?1+dp[c+stride+1]:Math.max(dp[c+stride],dp[c+1]);
 }
 const matches=new Map();
 for(let i=0,j=0;i<n&&j<m;){
  if(previous[i].path===current[j].path){matches.set(j,i);i++;j++}
  else if(dp[(i+1)*stride+j]>=dp[i*stride+j+1])i++;
  else j++;
 }
 // Reflow can reorder floating boxes without changing the files. Match any
 // remaining same path/hash occurrences before treating them as new references.
 const consumed=new Set(matches.values());
 for(let j=0;j<m;j++)if(!matches.has(j)){
  const i=previous.findIndex((p,k)=>!consumed.has(k)&&p.path===current[j].path);
  if(i>=0){matches.set(j,i);consumed.add(i)}
 }
 return current.flatMap((r,j)=>{
  const old=matches.has(j)?previous[matches.get(j)]:null;
  if(old&&old.sha===r.sha)return [];
  const {sha,...box}=r;return [{...box,kind:old?'changed':'new-reference'}];
 });
}
export function recordRevision(meta,prior,sameLayout){
 if(!prior)return;
 const has=meta.diff.length||meta.attachmentDiff?.length;
 if(has){meta.proofRevision={id:crypto.randomUUID()};if(prior.id)meta.diffBaseProof=prior.id;return}
 // A bookkeeping change to an unused input is not a new visible revision.
 if(sameLayout&&Array.isArray(meta.assetMap)&&Array.isArray(prior.assetMap)&&!diffVisibleAssets(prior.assetMap,meta.assetMap).length){
  meta.diff=prior.diff??[];
  meta.attachmentDiff=prior.attachmentDiff??[];
  if(prior.textDiffSchema)meta.textDiffSchema=prior.textDiffSchema;else delete meta.textDiffSchema;
  if(prior.diffBaseProof)meta.diffBaseProof=prior.diffBaseProof;
  if(prior.proofRevision)meta.proofRevision=prior.proofRevision;
  if(prior.annotationRevision)meta.annotationRevision=prior.annotationRevision;
 }
}
