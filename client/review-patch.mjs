// This file is also included in the Worker build. The server reconstructs every
// committed source from the original bytes and the immutable exact-replacement plan.
export function reviseText(path,source,replacements,links){
 const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
 const old=utf8.decode(source), normalize=s=>s.replace(/\r\n/g,'\n');
 const text=normalize(old), changes=[];
 for(const x of replacements.filter(v=>v.path===path)){
  const before=normalize(x.before), after=normalize(x.after), at=text.indexOf(before);
  if(at<0)throw Error('In '+path+' the original patch text was not found.');
  if(text.indexOf(before,at+1)>=0)throw Error(path+' contains multiple matches. Include more context in the patch.');
  if(before===after)throw Error(path+' contains a replacement that changes nothing.');
  // Offsets are UTF-16 units in the LF-normalized baseline source.
  if(links&&x.notes?.length===1)links.push({path,start:at,end:at+before.length,noteId:x.notes[0]});
  changes.push({at,end:at+before.length,after});
 }
 changes.sort((a,b)=>a.at-b.at);
 for(let i=1;i<changes.length;i++)if(changes[i].at<changes[i-1].end)throw Error(path+' has overlapping patches. Merge them before submitting.');
 let next=text;
 for(const {at,end,after} of changes.reverse())next=next.slice(0,at)+after+next.slice(end);
 if(old.includes('\r\n')&&!old.replace(/\r\n/g,'').includes('\n'))next=next.replace(/\n/g,'\r\n');
 if(!changes.length||next===old)throw Error(path+' has no changes.');
 return new TextEncoder().encode(next);
}
