import test from 'node:test';
import assert from 'node:assert/strict';
import {projectMatcher} from '../client/project-search.mjs';

test('project search preserves spelling and finds repeated matches',()=>{
 assert.deepEqual(projectMatcher('data')('Data and DATA'),['','Data',' and ','DATA','']);
 assert.deepEqual(projectMatcher('\u7a3f')('\u6587\u7a3f'),['\u6587','\u7a3f','']);
});
test('filenames and punctuation are literal and clearing restores text',()=>{
 for(const q of ['.tex','[a]','(draft)','a+b','*','\\','<b>']){
  assert.deepEqual(projectMatcher(q)('a'+q),['a',q,'']);
 }
 assert.deepEqual(projectMatcher('.tex')('latex'),['latex']);
 assert.deepEqual(projectMatcher('')('notes.tex'),['notes.tex']);
});
