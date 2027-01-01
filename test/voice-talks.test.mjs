/* 말로 주문의 이어 말하기. 키오스크처럼 떠 있는 창의 번호를 함께 보내고, 답대로 담고 고친다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../contracts/voice.mjs';
import {loadContract} from '../tools/contract.mjs';
import {world} from './lib/world.mjs';
import {held,seen} from './voice-talks.mjs';

const {seeds,hints}=loadContract();
const key=(store,lines)=>lines.map(l=>{const o=Object.entries(l.options).filter(([g,v])=>{const q=seeds[store].groups.find(q=>q.groupId===g);return v.length&&!(q.min===0&&v[0]===q.defaultOptionId)}).map(([g,v])=>g+'='+v.join('+')).sort().join(',');return `${l.itemId}${o?' '+o:''} x${l.quantity}`}).sort().join('; ');

async function play(store,says){
 const w=world(),me=await w.device(store),s=await me.call('POST','/v1/sessions',{storeId:store,channel:'KIOSK'});let cart=await me.call('GET','/v1/carts/'+s.cartId),open=null,r;const log=[];
 for(const raw of says){
  const {text}=V.fixNames(raw,{seed:seeds[store],hints}),pending=open&&{questionId:open.questionId,groupId:open.groupId??null,optionIds:(open.options||[]).map(o=>o.optionId)};
  r=await me.say({...s,cartRevision:cart.revision},text,{screen:'MENU',focus:null,pending,lastChange:cart.lastChange,ops:null});
  if(r.next==='ADD')cart=await me.add(cart,r.lines.map(l=>l.selection));
  else if(r.next==='CHANGE')cart=(await me.change(cart,{op:'MANY',commands:r.commands})).body;
  else if(r.next==='UNDO')cart=(await me.change(cart,{op:'UNDO',undoOf:r.undoOf})).body;
  if(r.questionId)open=r;else if(r.next!=='RETRY')open=null;
  log.push(`“${raw}” → ${r.next} {${key(store,cart.lines)}}`);
 }
 return {end:key(store,cart.lines),last:r,log};
}
for(const [name,talks] of [['고치면서 본 대화',seen],['고치기 전에 지어 둔 대화',held]])test(`이어 말하기: ${name} ${talks.length}개`,async t=>{
 let ok=0;
 await Promise.all(talks.map(async([store,says,want,note])=>{
  const {end,last,log}=await play(store,says),good=want.split('|').includes(end)&&(!/^값/.test(note)||last.next==='TELL'&&JSON.stringify(last).includes('값')||last.next==='TELL'&&/원/.test(last.speak));
  if(good)ok++;else t.diagnostic(`${store} 기대 {${want}} ${note}\n  ${log.join('\n  ')}`);
 }));
 t.diagnostic(`맞음 ${ok}/${talks.length}`);assert.equal(ok,talks.length);
});
