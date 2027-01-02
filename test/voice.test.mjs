import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as V from '../contracts/voice.mjs';
import {priceSelection,optionsKey} from '../contracts/price.mjs';
import {interpret} from '../src/engine/voice-rules.mjs';
import {loadContract} from '../tools/contract.mjs';
import {world} from './lib/world.mjs';
import {sentences} from './voice-sentences.mjs';

const {seeds,hints}=loadContract(),CASES=new URL('../../PRD/packages/contracts/voice-cases.json',import.meta.url),all=fs.existsSync(CASES)?JSON.parse(fs.readFileSync(CASES,'utf8')):null,cases=all?.cases,skip=cases?false:'voice-cases.json 은 공개하지 않는다. ../PRD 가 있을 때만 본다';
const key=(store,ls=[])=>ls.map(l=>{const p=priceSelection(seeds[store],l);return `${l.itemId} ${optionsKey(p.ok?p.options:l.options||{})} x${l.quantity}`}).sort().join('; ');
const DOES=['ADD','CHANGE','UNDO'];

/* 기획서의 비공개 사례가 없는 곳에서도 규칙 해석기를 확인한다. */
function hear(store,text,cart=[]){
 const ctx={seed:seeds[store],hints,text,cart,screen:'MENU'},ops=V.followOps(ctx)||V.quickOps(ctx)||interpret(ctx);
 return V.resolve(ops,ctx);
}
test('고쳐 말할 대상이 없을 때는 같은 메뉴를 더 담지 않는다. 새로 달라고 하면 더 담는다',()=>{
 const cart=[{lineId:'lin_1',itemId:'fries',options:{},quantity:1}];
 const r=hear('burger','치즈볼 말고 감자튀김이라고요',cart);
 assert.equal(r.next,'RETRY');assert.deepEqual(r.cart,cart);
 assert.equal(hear('burger','치즈볼 말고 감자튀김 하나 주세요',cart).cart[0].quantity,2);
});
test('시키지 말라는 메뉴와 예상 금액을 따져 보는 말은 주문에서 뺀다',()=>{
 assert.equal(hear('korean','고기만두는 시키지 마').next,'RETRY');
 assert.equal(key('korean',hear('korean','고기만두는 시키지 마 나는 비빔밥으로 해 줘').cart),'bibim  x1');
 assert.equal(hear('coffee','쿠키 추가하면 이만 원이 넘어가요?').next,'RETRY');
});
test('잔 수를 말한 순서대로 나누고 카페인 유무를 묻는 말도 알아듣는다',()=>{
 const r=hear('coffee','유자차 큰 거 네 잔 세 잔은 아이스 한 잔은 따뜻하게');
 assert.equal(key('coffee',r.cart),'citron size=l&temp=hot x1; citron size=l&temp=ice x3');
 assert.equal(hear('coffee','카페인 없는 거 있나요?').topic,'COFFEE');
});

test('새 문장: 규칙을 쓰기 전에 지은 문장으로 잰다',t=>{
 const read=s=>s.split(';').map(x=>x.trim()).filter(Boolean).map((x,i)=>{const w=x.split(' ');return {lineId:'lin_'+(i+1),itemId:w[0],options:Object.fromEntries(w.slice(1,-1).map(o=>o.split('=')).map(([g,v])=>[g,v.split('+')])),quantity:+w.at(-1).slice(1)}});
 let ok=0;const silent=[];
 for(const [store,before,text,next,after] of sentences){
  const cart=read(before),ctx={seed:seeds[store],hints,text,cart,lastChange:cart.length?{lineId:cart.at(-1).lineId,addedQuantity:cart.at(-1).quantity}:null,pending:null,screen:'MENU'},r=V.resolve(interpret(ctx),ctx);
  if(r.next===next&&key(store,r.cart)===key(store,after===undefined?cart:read(after)))ok++;else{if(DOES.includes(r.next))silent.push(text);t.diagnostic(`틀림 “${text}” → ${r.next} (기대 ${next})`)}}
 t.diagnostic(`맞음 ${ok}/${sentences.length}, 말없이 잘못 담음 ${silent.length}`);
 assert.deepEqual(silent,[]);assert.ok(ok>=48,`${ok}개만 맞았다`);
});

/* 사례의 장바구니와 물음을 저장소에 바로 적고 진짜 요청을 보낸다. 답의 모양은 world 가 계약과 견준다 */
async function ask(w,me,c,ops){
 const s=await me.call('POST','/v1/sessions',{storeId:c.store,channel:'KIOSK'}),id=n=>'lin_01KDT4QZ8M00000000000000'+String(n.replace('lin_','')).padStart(2,'0'),swap=v=>v&&JSON.parse(JSON.stringify(v).replace(/"lin_(\d+)"/g,(_,n)=>`"${id(n)}"`)),qst='qst_01KDT4QZ8M0000000000000001';
 w.edit(db=>{const cart=db.carts[s.cartId];cart.lines=swap(c.cart||[]).map(l=>({...l,options:priceSelection(seeds[c.store],l).options,unitPriceWon:priceSelection(seeds[c.store],l).unitPriceWon}));
  if(c.pending)db.questions[qst]={optionIds:[],groupId:null,steps:[],then:[],...swap(c.pending),questionId:qst,sessionId:s.sessionId,cartRevision:cart.revision,utteranceId:w.id('utt'),expectedRevision:cart.revision,heard:'',answered:false}});
 return me.say(s,c.text,{screen:c.screen||'MENU',pending:c.pending?{questionId:qst,groupId:c.pending.groupId??null,optionIds:c.pending.optionIds||[]}:null,lastChange:c.lastChange?{actionId:w.id('act'),addedQuantity:0,...swap(c.lastChange)}:null,ops:ops&&JSON.parse(JSON.stringify(ops).replace(/"lin_(\d+)"/g,(_,n)=>`"${id(n)}"`).replace(/"qst_1"/g,`"${qst}"`))});
}
for(const [name,own] of [['정답 할 일 목록을 보내면',true],['글만 보내면(규칙 해석기)',false]])test(`사례${cases?' '+cases.length+'개':''}: ${name} 기대한 일과 사실을 말한다`,{skip},async t=>{
 const w=world(),kiosks={};for(const s of ['coffee','burger','korean'])kiosks[s]=await w.device(s);let ok=0;const silent=[];
 for(const c of cases){
  const e=c.expect,ctx={seed:seeds[c.store],hints,...c,seedless:undefined},r=await ask(w,kiosks[c.store],c,own?c.ops:null),plan=V.resolve(own?c.ops:interpret(ctx),ctx),bad=[];
  if(r.next!==e.next)bad.push(`${r.next} (기대 ${e.next})`);
  if(e.cart&&key(c.store,plan.cart)!==key(c.store,e.cart))bad.push(`장바구니 ${key(c.store,plan.cart)} (기대 ${key(c.store,e.cart)})`);
  const said=[r.speak,r.title,r.text,r.difference].join(' ');for(const i of e.includes||[])if(!said.includes(i))bad.push(`‘${i}’를 말하지 않았다: ${said}`);
  if(e.staffSuggested!==undefined&&r.staffSuggested!==e.staffSuggested)bad.push('직원 부르기');if((e.then||[]).length!==(r.then||[]).length)bad.push('이어서 할 일 수');
  if(!bad.length)ok++;else{if(DOES.includes(r.next))silent.push(c.id);t.diagnostic(`${c.id} “${c.text}” ${bad.join(' / ')}`)}}
 t.diagnostic(`맞음 ${ok}/${cases.length}, 말없이 잘못 담음 ${silent.length}`);
 assert.deepEqual(silent,[]);assert.ok(ok>=cases.length*.98,`${ok}개만 맞았다`);
});

/* 방금 뺀 것(dropped)은 서버가 제 기록에서 찾으므로 여기서는 넣을 수 없다. 그런 대화는 voice-talks 에서 본다 */
test('이어서 하는 말의 사례: 글만 보내도 앞의 물음과 알림에 이어서 푼다',{skip},async t=>{
 const w=world(),kiosks={},follow=all.follow.filter(c=>!c.dropped);for(const s of ['coffee','burger','korean'])kiosks[s]=await w.device(s);const bad=[];
 for(const c of follow){
  const e=c.expect,r=await ask(w,kiosks[c.store],c,null),plan=V.resolve([],{seed:seeds[c.store],hints,screen:'MENU',...c});
  if(r.next!==e.next)bad.push(`${c.id} “${c.text}” ${r.next} (기대 ${e.next})`);
  if((e.lineIds||[]).length!==(r.lineIds||[]).length)bad.push(`${c.id} “${c.text}” 고를 줄 ${r.lineIds?.length||0}`);
  if(key(c.store,plan.cart)!==key(c.store,e.cart||c.cart))bad.push(`${c.id} “${c.text}” 장바구니 ${key(c.store,plan.cart)}`);
 }
 t.diagnostic(`사례 ${follow.length}개`);assert.deepEqual(bad,[]);
});
