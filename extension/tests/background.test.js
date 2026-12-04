import { test } from 'node:test';
import assert from 'node:assert/strict';
const listeners = {};
const event = name => ({ addListener(fn) { listeners[name] = fn; } });
const stored = {}; let tabId=100; const created=[], injections=[];
globalThis.chrome = {
 storage:{session:{async get(key){return key ? {[key]:stored[key]} : {...stored};},async set(obj){Object.assign(stored,structuredClone(obj));},async remove(key){delete stored[key];}}},
 runtime:{onMessageExternal:event('external'),onMessage:event('internal')},
 tabs:{onUpdated:event('updated'),onRemoved:event('removed'),async create(args){created.push(args);return {id:++tabId,status:'loading'};}},
 alarms:{onAlarm:event('alarm'),async create(){}},
 scripting:{async executeScript(options){injections.push(options);return [{result:{ok:true}}];}}
};
await import('../background.js');
const sender = owner => ({url:'http://localhost:5173/posts/1',tab:{id:owner},frameId:0});
const external=(msg, who=sender(1))=>new Promise(resolve=>listeners.external(msg,who,resolve));
const internal=(msg,tab,frame=2)=>new Promise(resolve=>listeners.internal(msg,{url:'https://blog.naver.com/editor',tab:{id:tab},frameId:frame},resolve));
const content=title=>({title,blocks:[{type:'paragraph',text:title}]});
test('tab isolation, duplicate protection, restart and results',async()=>{
 const a='aaaaaaaa-1111-1111',b='bbbbbbbb-2222-2222';
 assert.equal((await external({type:'EXPORT',id:a,content:content('A')})).ok,true);
 assert.equal((await external({type:'EXPORT',id:a,content:content('changed')})).ok,true);
 assert.equal(created.length,1);
 assert.equal((await external({type:'EXPORT',id:b,content:content('B')},sender(2))).ok,true);
 assert.equal((await external({type:'STATUS',id:a},sender(2))).ok,false);
 // 서비스 워커 재시작 후에도 탭별 요청을 복구합니다.
 await import('../background.js?restart=1');
 const ca=await internal({type:'CLAIM'},101), cb=await internal({type:'CLAIM'},102);
 assert.equal(ca.content.title,'A');assert.equal(cb.content.title,'B');
 assert.equal((await internal({type:'CLAIM'},101,3)).ok,false);
 assert.equal((await internal({type:'RESULT',id:a,ok:true},102)).ok,false);
 assert.equal((await internal({type:'RESULT',id:a,ok:true},101)).ok,true);
 assert.equal((await external({type:'STATUS',id:a})).status,'done');
 assert.equal(stored['export:'+a].content,undefined);
});
test('untrusted origins cannot submit content',async()=>{
 assert.equal((await external({type:'PING'},{url:'https://evil.example',tab:{id:1},frameId:0})).ok,false);
 assert.equal((await external({type:'PING'},sender(1))).ok,true);
});
test('login wait, failed insertion and timeout are reported',async()=>{
 const id='cccccccc-3333-3333';
 await external({type:'EXPORT',id,content:content('C')},sender(3));
 listeners.updated(103,{status:'complete'},{url:'https://nid.naver.com/nidlogin.login'});
 assert.equal((await external({type:'STATUS',id},sender(3))).status,'login_required');
 const claim=await internal({type:'CLAIM'},103);
 assert.equal(claim.ok,true);
 await internal({type:'RESULT',id,ok:false},103);
 assert.equal((await external({type:'STATUS',id},sender(3))).status,'failed');
 const id2='dddddddd-4444-4444';
 await external({type:'EXPORT',id:id2,content:content('D')},sender(4));
 listeners.alarm({name:'expire:'+id2});
 assert.equal((await external({type:'STATUS',id:id2},sender(4))).code,'TIMEOUT');
 assert.equal(stored['export:'+id2].content,undefined);
});
test('image upload is restricted to the claimed frame and submitted only once',async()=>{
 const id='eeeeeeee-5555-5555';
 await external({type:'EXPORT',id,content:{title:'사진',blocks:[{type:'image',url:'data:image/png;base64,cGhvdG8=',caption:''}]}},sender(9));
 const tab=stored['export:'+id].tabId;
 await internal({type:'CLAIM'},tab,2);
 assert.equal((await internal({type:'UPLOAD_IMAGE',id,index:0},tab,3)).ok,false);
 assert.equal((await internal({type:'UPLOAD_IMAGE',id,index:0},tab,2)).ok,true);
 assert.equal(injections.at(-1).world,'MAIN');
 assert.deepEqual(injections.at(-1).target,{tabId:tab,frameIds:[2]});
 assert.equal((await internal({type:'UPLOAD_IMAGE',id,index:0},tab,2)).ok,false);
});
