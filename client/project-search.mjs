// Captured odd segments preserve the spelling of each literal match.
export function projectMatcher(query){
 if(!query)return text=>[text];
 const literal=query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const pattern=new RegExp('('+literal+')','iu');
 return text=>text.split(pattern);
}
