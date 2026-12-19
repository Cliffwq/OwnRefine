import test from 'node:test';
import assert from 'node:assert/strict';
import {isTexClock,withTexClock,readTexClock} from '../client/tex-clock.mjs';

test('retain real TeX date/time for history without adding lines or moving the format directive',()=>{
 const source='%&pdflatex\n\\documentclass{article}\nA document.';
 const clock={v:1,year:2004,month:2,day:29,time:1439};
 const edited=withTexClock(source,clock);
 assert.match(edited.source,/^%&pdflatex\n\\year=2004\\relax\\month=2\\relax\\day=29\\relax\\time=1439\\relax /);
 assert.equal(edited.source.split('\n').length,source.split('\n').length);
 assert.deepEqual(readTexClock('before\n'+edited.tag+' 2004 2 29 1439\nafter',edited.tag),clock);
 assert.equal(readTexClock(edited.tag+' 2004 2 29 1439\n'+edited.tag+' 2004 2 29 1439',edited.tag),null);
 assert.equal(isTexClock({...clock,year:2003}),false);
 assert.equal(isTexClock({...clock,time:1440}),false);
});
