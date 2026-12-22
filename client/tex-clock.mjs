export function isTexClock(v){
 return v?.v===1&&Number.isInteger(v.year)&&v.year>=1970&&v.year<=9999&&
  Number.isInteger(v.month)&&v.month>=1&&v.month<=12&&Number.isInteger(v.day)&&v.day>=1&&
  v.day<=new Date(Date.UTC(v.year,v.month,0)).getUTCDate()&&Number.isInteger(v.time)&&v.time>=0&&v.time<1440;
}

export function withTexClock(source,clock){
 // No inserted source lines, and a format-selection line must stay first.
 const magic=source.match(/^(\uFEFF?%&[^\r\n]*(?:\r\n|\n|\r))/)?.[1]||'';
 const head=magic||source.startsWith('\uFEFF')&&'\uFEFF'||'';
 const tag='PPClock'+crypto.randomUUID().replaceAll('-','').slice(0,16);
 const force=isTexClock(clock)?`\\year=${clock.year}\\relax\\month=${clock.month}\\relax\\day=${clock.day}\\relax\\time=${clock.time}\\relax `:'';
 const read=`\\typeout{${tag} \\the\\year\\space\\the\\month\\space\\the\\day\\space\\the\\time}`;
 return {source:head+force+read+source.slice(head.length),tag};
}

export function readTexClock(log,tag){
 if(!/^PPClock[0-9a-f]{16}$/.test(tag??''))return null;
 const found=[...log.matchAll(new RegExp('^'+tag+'[ \\t]+(\\d+)[ \\t]+(\\d+)[ \\t]+(\\d+)[ \\t]+(\\d+)[ \\t]*\\r?$','gm'))];
 if(found.length!==1)return null;
 const [,year,month,day,time]=found[0];const v={v:1,year:+year,month:+month,day:+day,time:+time};
 return isTexClock(v)?v:null;
}
