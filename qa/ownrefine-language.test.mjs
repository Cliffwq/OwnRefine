import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import zh from '../client/i18n/zh-CN.mjs';
import {chooseLanguage} from '../client/i18n.mjs';

test('language preference takes priority over browser locale',()=>{
 assert.equal(chooseLanguage(null,'zh-Hant'),'zh-CN');
 assert.equal(chooseLanguage(null,'en-US'),'en');
 assert.equal(chooseLanguage('zh-CN','en'),'zh-CN');
 assert.equal(chooseLanguage('en','zh'),'en');
});
test('all explicit UI translations have a Simplified Chinese entry',()=>{
 for(const name of ['app','annotations-ui','cloud','revision-labels']){
  const src=readFileSync(new URL('../client/'+name+'.mjs',import.meta.url),'utf8');
  for(const [,key] of src.matchAll(/(?:tr\(|counted\([\w.]+,)'([^']+)'\)/g))
   assert.ok(Object.hasOwn(zh,key.replaceAll('\\n','\n')),key);
 }
});

test('tracked text uses English outside the Chinese README and i18n',t=>{
 const root=new URL('../',import.meta.url);
 if(!existsSync(new URL('.git',root)))return t.skip('Requires a Git checkout');
 const paths=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const unexpected=[];
 for(const path of paths){
  if(path==='README.zh-CN.md'||path==='client/i18n.mjs'||path.startsWith('client/i18n/'))continue;
  const bytes=readFileSync(new URL(path,root));
  if(bytes.includes(0))continue;
  if(/\p{Script=Han}/u.test(path+bytes.toString('utf8')))unexpected.push(path);
 }
 assert.deepEqual(unexpected,[]);
});

test('new-project placeholder is generic in both languages',()=>{
 const html=readFileSync(new URL('../client/index.html',import.meta.url),'utf8');
 assert.match(html,/<input id="projectName"[^>]*placeholder="Enter project name"/);
 assert.match(html,/<a[^>]*id="download"[^>]*download="proof\.pdf"/);
 assert.equal(zh['Enter project name'],'\u8bf7\u8f93\u5165\u9879\u76ee\u540d\u79f0');
});
