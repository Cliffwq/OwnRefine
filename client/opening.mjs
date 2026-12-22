// A direct project link can start its private read while the PDF viewer loads.
// A portal or a different project does not prefetch any project bytes.
const id=new URLSearchParams(location.search).get('project');
let initial=null;
export const openingUrl=(project,path)=>'/api/projects/'+encodeURIComponent(project)+'/open'+(path?'?'+new URLSearchParams({path}):'');
if(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id??'')){
 const url=openingUrl(id),request=performance.now();
 initial={url,job:fetch(url,{cache:'no-store',credentials:'same-origin'}).then(async r=>{
  const headerAt=performance.now();
  const text=await r.text();
  return {status:r.status,headerAt,text,downloadedAt:performance.now(),request};
 }).catch(()=>null)};
}
export function takeOpening(url,initialNavigation){
 if(!initialNavigation||initial?.url!==url)return null;
 const job=initial.job;initial=null;return job;
}
