/* 서로 상태를 모르는 두 더미 사이의 QR코드 22자 (docs/DUMMY.md 5절) */
import test from 'node:test';
import assert from 'node:assert/strict';
import {choices,pack,unpack} from '../src/engine/packed-code.mjs';
import {optionsKey} from '../contracts/price.mjs';
import {loadContract} from '../tools/contract.mjs';
import {world,startCard,report} from './lib/world.mjs';

const {seeds}=loadContract(),NOW=Date.parse('2026-12-31T03:00:00.000Z'),SHAPE=/^[A-Za-z0-9_-]{22}$/;
const key=ls=>ls.map(l=>`${l.itemId}|${optionsKey(l.options)}|${l.quantity}`).join('/');
/* 돌릴 때마다 같은 값이 나오는 난수 */
const dice=(seed=1)=>n=>{seed=(seed*48271)%2147483647;return seed%n};
const make=(storeId,lines,more={})=>pack({storeId,catalog:seeds[storeId],lines,fulfillment:'TAKEOUT',textLevel:null,hint:7,now:NOW,...more}),open=(storeId,code,now=NOW)=>unpack(code,{storeId,catalog:seeds[storeId],now});

for(const storeId of Object.keys(seeds))test(`${storeId}: 모든 메뉴와 선택, 1개부터 최대까지 그대로 돌아온다`,t=>{
 const {list}=choices(seeds[storeId]);let n=0;
 for(const [i,c] of list.entries()){const max=seeds[storeId].items.find(x=>x.itemId===c.itemId).maxQuantity;
  /* 수량은 모두, 매장·포장과 글자 크기와 힌트는 돌아가며 */
  for(let quantity=1;quantity<=max;quantity++){const fulfillment=[null,'DINE_IN','TAKEOUT'][(i+quantity)%3],textLevel=[null,1,2,3][quantity%4],hint=(i*7+quantity)%64,code=make(storeId,[{...c,quantity}],{fulfillment,textLevel,hint}),r=SHAPE.test(code)&&open(storeId,code);
   if(!r||key(r.lines)!==key([{...c,quantity}])||r.fulfillment!==fulfillment||r.textLevel!==textLevel||r.hint!==hint)assert.fail(`${c.itemId} ${optionsKey(c.options)} x${quantity} → ${code}`);n++}}
 t.diagnostic(`메뉴와 선택 ${list.length}가지, 모두 ${n}번`);assert.equal(new Set(list.map(c=>c.itemId)).size,seeds[storeId].items.filter(i=>i.active).length);
});
test('여섯 줄까지: 흔한 장바구니는 모두, 아무렇게나 고른 것은 얼마나 들어가는지',t=>{
 for(const storeId of Object.keys(seeds)){
  const {list}=choices(seeds[storeId]),roll=dice(),usual=list.filter(c=>c.w>1),row=(from,most)=>({...from[roll(from.length)],quantity:1+roll(most)});let plain=0,any=0;
  for(let n=0;n<500;n++){
   const a=Array.from({length:6},()=>row(usual,2)),b=Array.from({length:6},()=>row(list,3));
   for(const [ls,hit] of [[a,()=>plain++],[b,()=>any++]]){const code=make(storeId,ls);if(!code)continue;assert.equal(key(open(storeId,code).lines),key(ls));hit()}}
  t.diagnostic(`${storeId}: 추가 선택 없는 여섯 줄 ${plain}/500, 아무 선택이나 여섯 줄 ${any}/500`);assert.equal(plain,500);}
});
test('한 글자라도 바뀌면, 다른 매장이면, 메뉴판이 바뀌면 받지 않는다',()=>{
 const lines=[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:2}],code=make('coffee',lines),B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';let tried=0,passed=0;
 for(let i=0;i<22;i++)for(const c of B64)if(c!==code[i]){tried++;if(open('coffee',code.slice(0,i)+c+code.slice(i+1)))passed++}
 assert.equal(tried,22*63);assert.equal(passed,0);assert.equal(open('burger',code),null);assert.equal(unpack(code,{storeId:'coffee',catalog:{...seeds.coffee,catalogVersion:seeds.coffee.catalogVersion+1},now:NOW}),null);
 assert.equal(open('coffee','q3Vd7mXn0aKf2TzPLr8YwA'),null);
});

/** 휴대폰의 더미와 키오스크의 더미. 시계는 함께 간다 */
async function pair(lines,skewMs=0){
 const phone=world({crossDevice:false}),shop=world({crossDevice:false,start:phone.now+skewMs}),g=await phone.guest(),k=await shop.device(),s=await g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',fulfillment:'TAKEOUT',atStore:true}),cart=await g.add(s,lines);
 const r=await g.raw('POST','/v1/handoff-codes',{cartId:cart.cartId,expectedRevision:cart.revision,textLevel:3}),session=()=>k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});
 return {phone,shop,g,k,cart,note:r.headers['x-dummy-note'],...r.body,session,claim:async s=>k.raw('POST','/v1/handoff-codes/claim',{sessionId:s.sessionId,code:r.body.code}),pass:async ms=>{await phone.pass(ms);await shop.pass(ms)}};
}
const TWO=[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1},{itemId:'latte',options:{temp:['hot'],size:['m']},quantity:2}];
test('넘겨서 결제하면 양쪽에서 같은 번호가 나온다. 같은 요청은 다시 와도 같고, 다른 손님은 못 쓴다',async()=>{
 const p=await pair(TWO);assert.equal(p.qrText,`ON1/coffee/${p.code}`);const s=await p.session(),h=(await p.claim(s)).body;assert.deepEqual([h.status,h.textLevel,h.cart.totalWon,h.cart.fulfillment],['CLAIMED',3,13000,'TAKEOUT']);
 assert.equal((await p.claim(s)).body.handoffId,h.handoffId);
 const app=await p.g.listen('/v1/me/events?storeId=coffee'),there=await p.phone.dummy('POST','handoffs/claimed',{code:p.code});assert.equal(app.of('handoff.changed')[0].data.status,'CLAIMED');
 assert.equal((await p.g.change(p.cart,{op:'CLEAR'})).body.code,'CART_LOCKED');
 const o=await p.k.call('POST','/v1/orders',{sessionId:s.sessionId,cartId:h.cart.cartId,expectedRevision:h.cart.revision,expectedTotalWon:13000,fulfillment:'TAKEOUT',handoffId:h.handoffId}),a=await startCard(p.k,o);await report(p.k,o,a,'APPROVED');await p.pass(1200);const number=(await p.k.call('GET',`/v1/orders/${o.orderId}`)).ticket.number;
 await p.pass(12e3);const mine=(await p.g.call('GET','/v1/me/orders?active=true')).orders[0];assert.equal(mine.ticket.number,number);assert.ok(number>=600&&number<664);assert.equal((await p.g.call('GET',`/v1/handoffs/${there.handoffId}`)).status,'COMPLETED');
 const next=await p.session();assert.equal((await p.claim(next)).body.code,'HANDOFF_EXPIRED');
});
test('시간: 60초와 시계 차이 60초까지 받는다',async()=>{
 for(const [skew,wait,want] of [[0,55e3,200],[-50e3,0,200],[50e3,55e3,200],[0,130e3,410],[-70e3,0,410]]){const p=await pair(TWO,skew);await p.pass(wait);assert.equal((await p.claim(await p.session())).status,want,`시계 차이 ${skew/1e3}초, ${wait/1e3}초 뒤`)}
});
test('다 안 들어가면 too-large 를 붙이고, 키오스크에는 만료로 보인다',async()=>{
 const {list}=choices(seeds.coffee),big=list.filter(c=>c.w===1).filter((_,i)=>i%41===0).slice(0,10).map(c=>({itemId:c.itemId,options:c.options,quantity:20})),p=await pair(big);
 assert.equal(p.note,'too-large');assert.match(p.code,SHAPE);assert.equal((await p.claim(await p.session())).body.code,'HANDOFF_EXPIRED');
 assert.equal((await pair(TWO)).note,undefined);
});
test('키오스크에서 품절인 메뉴도 넘어오고 그 줄에 표시된다',async()=>{
 const p=await pair(TWO);await p.shop.dummy('PUT','stock/coffee/item:latte',{soldOut:true});assert.deepEqual((await p.claim(await p.session())).body.cart.lines.map(l=>l.soldOut),[false,true]);
});
