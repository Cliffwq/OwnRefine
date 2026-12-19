import test from 'node:test';
import assert from 'node:assert/strict';
import {stripClassicTrace} from '../client/strip-classic-trace.mjs';

const prefix='OwnRefineFigure00000000000000000000000000000001_';
function fixture({direct=false,incremental=false,remainder=false,forms=false}={}){
 const dest=prefix+'1';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R /Names << /Dests <</Names [(Doc-Start) [3 0 R /XYZ 0 0 null]]>> >>'+(forms?' /AcroForm <<>>':'')+' >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots '+(direct?'[5 0 R 6 0 R]':'4 0 R')+' >>',
  '[5 0 R 6 0 R]',
  '<< /Type /Annot /Subtype /Link /Rect [10 20 60 80] /F 2 /Border [0 0 0] /Dest ('+dest+') >>',
  '<< /Type /Annot /Subtype /Link /Rect [1 2 3 4] /A << /S /URI /URI (https://example.invalid/) >> >>',
  remainder?'('+prefix+'2)':'<< /Creator (TeX) /Producer (pdfTeX) >>'
 ];
 let s='%PDF-1.5\n';const offsets=[0];
 objects.forEach((o,i)=>{offsets.push(s.length);s+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});
 const x=s.length;
 s+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+
  'trailer\n<< /Root 1 0 R /Size '+offsets.length+(incremental?' /Prev 17':'')+' >>\nstartxref\n'+x+'\n%%EOF\n';
 return {bytes:Buffer.from(s),markers:[{id:'5R',pageRef:{num:3,gen:0},dest}],x,offsets};
}

test('same-length cleanup preserves other links, original catalog, metadata and xref',()=>{
 for(const direct of [true,false]){
  const {bytes,markers,x,offsets}=fixture({direct}), copy=Buffer.from(bytes);
  const result=stripClassicTrace(bytes,markers,prefix);assert.equal(result.removed,1,result.reason);
  assert.deepEqual(bytes,copy);const out=Buffer.from(result.pdf);
  assert.equal(out.length,bytes.length);assert.equal(out.includes(prefix),false);
  assert.deepEqual(out.subarray(x),bytes.subarray(x));
  for(const id of [1,2,6,7])assert.deepEqual(out.subarray(offsets[id],offsets[id+1]??x),bytes.subarray(offsets[id],offsets[id+1]??x));
  assert.match(out.subarray(offsets[5],offsets[6]).toString(),/^5 0 obj\nnull[ ]+\nendobj\n$/);
 }
});

test('refuse incremental or interactive documents and mismatched marker ownership',()=>{
 for(const option of ['incremental','remainder','forms']){
  const {bytes,markers}=fixture({[option]:true});assert.equal(stripClassicTrace(bytes,markers,prefix).pdf,null);
 }
 const {bytes,markers}=fixture();
 assert.equal(stripClassicTrace(bytes,[{...markers[0],id:'6R'}],prefix).pdf,null);
 assert.equal(stripClassicTrace(bytes,[{...markers[0],pageRef:{num:1,gen:0}}],prefix).pdf,null);
 assert.equal(stripClassicTrace(bytes,[],prefix).pdf,null);
});
