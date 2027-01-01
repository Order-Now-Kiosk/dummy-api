/* examples.json 의 이야기를 적힌 순서대로 돌린다. 요청은 적힌 그대로 보내고, 답과 이벤트는 아이디·시각을 뺀 모든 값을 견준다.
   우리와 다를 수밖에 없는 값은 differs 에 까닭과 함께 적는다. 거기 적었는데 같아지면 그것도 틀린 것으로 본다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {world,startCard,report} from './lib/world.mjs';
import {loadContract,loadOpenapi} from '../tools/contract.mjs';
import {check} from '../src/engine/schema.mjs';

const {scenarios}=JSON.parse(fs.readFileSync(new URL('../contracts/examples.json',import.meta.url))),pin='000000',S='/v1/stores/coffee';
const ID=/\b(ses|crt|act|lin|ord|att|hof|dev|hlp|ref|cfl|qst|utt)_[0-9A-HJKMNP-TV-Z]{26}\b/g,TIME=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,CODE=/q3Vd7mXn0aKf2TzPLr8YwA/g;
const AME={itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1};

/** 예시와 같은 판 번호의 메뉴판·배치, 128번이 나올 차례, 직원이 손으로 하는 매장 */
async function stage(){
 const contract=loadContract();contract.seeds.coffee.catalogVersion=18;contract.seeds.coffee.layout.layoutVersion=12;const w=world({contract});
 await w.dummy('PUT','control',{autopilot:false});await w.dummy('PUT','stores/coffee',{capabilities:{camera:false}});w.edit(db=>{db.stores.coffee.lastNumber=127});
 const o=await w.owner(),tablet=await w.extra('STAFF_TABLET'),{code}=await o.call('POST',`${S}/device-codes`,{kind:'KIOSK',label:'3번 키오스크',place:'입구 왼쪽',terminalId:'t3'}),k=await w.device('coffee',code),beat=(nfc,printer='READY')=>k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0',terminal:'READY',printer,nfc,qr:'READY',pendingResults:0});await beat('READY');
 const [g,kim,park]=[await w.guest(),await w.staff('김직원',tablet),await w.staff('박점장',tablet)],ears={staff:await tablet.listen(`${S}/events`),kiosk:await k.listen(`${S}/events`)};
 /* 예시의 아이디 ↔ 우리 아이디 */
 const ours=new Map(),theirs=new Map(),bind=(a,b)=>{ours.set(a,b);theirs.set(b,a);return b};
 const z={w,o,tablet,k,g,kim,park,ears,beat,bind,last:null,at:{deviceId:k.id,targetKey:'option:size:l'},
  id:(prefix,n)=>`${prefix}_01KDT4QZ8M00000000000000${String(n).padStart(2,'0')}`,
  real:body=>body&&JSON.parse(JSON.stringify(body).replace(ID,m=>ours.get(m)||bind(m,w.id(m.slice(0,3)))).replace(CODE,m=>ours.get(m)||m)),
  same(want,got,at,differs){
   const why=Object.keys(differs).find(d=>at===d||at.endsWith('.'+d));if(why){assert.notDeepEqual(got,want,`${at}: 이제 예시와 같다. differs 에서 뺀다`);return}
   if(typeof want==='string'&&typeof got==='string'){
    if(TIME.test(want))return assert.match(got,TIME,at);
    const learn=re=>{const a=want.match(re)||[],b=got.match(re===CODE?/[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g:re)||[];a.forEach((x,i)=>{if(!ours.has(x)&&b[i])bind(x,b[i])})};learn(ID);learn(CODE);
    return assert.equal(got,want.replace(ID,m=>ours.get(m)).replace(CODE,m=>ours.get(m)),at)}
   if(Array.isArray(want)){assert.equal(got?.length,want.length,`${at} 의 수\n${JSON.stringify(got)}`);return want.forEach((v,i)=>z.same(v,got[i],`${at}[${i}]`,differs))}
   if(want&&typeof want==='object'){assert.ok(got&&typeof got==='object',`${at}: ${JSON.stringify(got)}`);assert.deepEqual(Object.keys(got).filter(k=>!(k in want)),[],`${at} 에 예시에 없는 칸`);for(const [k,v] of Object.entries(want))if(!['requestId','seq'].includes(k))z.same(v,got[k],at?`${at}.${k}`:k,differs);return}
   assert.equal(got,want,at)},
  note(body){for(const v of [body,body?.data])for(const n of ['sessionId','cartId','orderId','attemptId','handoffId','helpId','refundId','conflictId','questionId'])if(v?.[n])z.at[n]=v[n]},
  /** 이야기 안에서 같은 아이디로 적힌 다른 것. 이제부터 이것을 가리킨다 */
  again(prefix,n,real){const old=ours.get(z.id(prefix,n));if(old)theirs.delete(old);return bind(z.id(prefix,n),real)},
  /** 예시에는 없는 준비. 예시의 아이디를 준비한 것에 잇는다 */
  async session({who=k,revision,lines=[],n=1,lineIds=[7,8,9],...more}={}){
   const s=await who.call('POST','/v1/sessions',{storeId:'coffee',channel:who===g?'APP':'KIOSK',fulfillment:'TAKEOUT',...(who===g?{atStore:true}:{}),...more});z.at.sessionId=s.sessionId;
   if(n)bind(z.id('ses',n),s.sessionId);bind(z.id('crt',1),s.cartId);z.at.cartId=s.cartId;const cart=lines.length?await who.add(s,lines):await who.call('GET',`/v1/carts/${s.cartId}`);
   cart.lines.forEach((l,i)=>bind(z.id('lin',lineIds[i]),l.lineId));if(cart.lastChange)bind(z.id('act',42),cart.lastChange.actionId);
   if(revision){w.edit(db=>{db.carts[s.cartId].revision=revision});cart.revision=revision}return {...s,cartRevision:cart.revision,cart}},
  async order(s,n=9){const o=await k.call('POST','/v1/orders',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:s.cartRevision,expectedTotalWon:s.cart.totalWon,fulfillment:'TAKEOUT'});bind(z.id('ord',n),o.orderId);z.at.orderId=o.orderId;return o},
  async pay(o,n=1,...results){const a=await startCard(k,o);bind(z.id('att',n),a.attemptId);z.at.attemptId=a.attemptId;for(const r of results)await report(k,o,a,r,r==='APPROVED'?{terminalTxId:'T3-000182',cardName:'체험카드',maskedPan:'1234-56**-****-7890'}:{});return a}};
 return z;
}
/* 누가 부르는 요청인지 */
const WHO={acceptOrder:'tablet',moveOrder:'kim',recallOrder:'kim',pickUpOrder:'g',claimHelp:'kim',completeHelp:'kim',confirmCash:'kim',setStock:'kim',createHandoff:'g',createHandoffCode:'g',releaseHandoff:'g',getHandoff:'g',resolvePayment:'park',resolveConflict:'park',refundOrder:'park',listUnresolved:'park',saveLayoutDraft:'park',publishLayout:'park',updateDevice:'park'};
const EAR={'handoff.pending':'kiosk','handoff.changed':'kiosk','handoff.release_requested':'kiosk','refund.changed':'kiosk','layout.published':'kiosk','accepting.changed':'kiosk'};

async function play(name,{setup=()=>{},before={},ask={},who={},headers={},differs={}}){
 const story=scenarios.find(s=>s.name===name),z=await stage(),{contract}=z.w,done=[];assert.ok(story,name);await setup(z);
 const send=async(op,body,i)=>{
  const o=contract.ops.find(o=>o.id===op),me=z[who[i]||WHO[op]||'k'],real=z.real(body)??null,path=o.path.replace(/\{(\w+)\}/g,(_,n)=>n==='storeId'?'coffee':z.at[n]);
  return z.last=await me.raw(o.method,path,real,{...(op==='changeCart'?{key:real.actionId}:{}),headers:headers[i]?.(z)||{}})};
 let sent=null;
 for(const [i,step] of story.steps.entries()){
  await before[i]?.(z);const at=`${i} `;
  if(step.request){z.last=await send(step.request,step.body,i);sent=step.request;assert.ok(z.last.status<400||story.steps[i+1]?.response===step.request,`${at}${step.request} → ${JSON.stringify(z.last.body)}`);z.note(z.last.body);done.push(i)}
  else if(step.response){
   if(ask[i])z.last=await ask[i](z);else if(sent!==step.response)z.last=await send(step.response,null,i);sent=null;
   assert.equal(z.last.status,step.status,`${at}${step.response} → ${JSON.stringify(z.last.body)}`);z.same(step.body,z.last.body,`${i}`,differs);z.note(z.last.body);done.push(i)}
  else if(step.event){
   const heard=z.ears[EAR[step.event]||'staff'].of(step.event),e=heard.find(e=>e.revision===step.body.revision&&!e.used&&!Object.entries(step.body.data).some(([k,v])=>['status','customerLeft'].includes(k)&&e.data[k]!==v));assert.ok(e,`${at}${step.event} 이 오지 않았다. 온 것: ${JSON.stringify(heard)}`);
   e.used=true;const {used,...plain}=e;z.same(step.body,plain,`${i}`,differs);done.push(i)}
 }
 return {done:done.length,bridge:story.steps.filter(s=>s.bridge).length,all:story.steps.length};
}
const tell=(t,r)=>t.diagnostic(`${r.all}단계 가운데 ${r.done}단계를 견줬다${r.bridge?`. 기기 프로그램 메시지 ${r.bridge}단계는 서버의 일이 아니다`:''}`);

const STORIES={
 '한 잔 주문해서 받기까지':{},
 '말로 담기':{setup:z=>z.session({revision:7}),differs:{
   '7.fulfillment':'예시는 빈 장바구니에서 null 이지만 먹고 가기·포장은 손님이 고른 것이라 되돌리기로 지우지 않는다'}},
 '말로 물었을 때 되묻기와 답하기':{
   setup:async z=>{const s=await z.session({revision:7});z.say=(text,n=42)=>z.k.raw('POST','/v1/voice/resolve',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:7,utteranceId:z.again('utt',n,z.w.id('utt')),screen:'MENU',catalogVersion:18,focus:null,pending:null,lastChange:null,text,ops:null,stt:null,nlu:null})},
   ask:{0:z=>z.say('아메리카노 하나'),3:z=>z.say('아메리카노 얼마예요'),4:z=>z.say('땅콩 들어가요?'),5:z=>z.say('직원 좀 불러 주세요'),6:z=>z.say('어… 그거'),
    7:async z=>{z.w.edit(db=>{const c=db.carts[z.at.cartId];c.lines=[{lineId:z.real(z.id('lin',7)),...AME,quantity:2,unitPriceWon:4000}]});return z.say('하나는 얼음 빼 주고 화장실은 어디예요?',44)},
    9:async z=>{await z.w.dummy('POST','fail',{operationId:'resolveVoice',code:'VOICE_TIMEOUT'});return z.say('아메리카노 하나')}},
   differs:{'0.options[0].note':'메뉴판에 “얼음이 들어가요”가 적혀 있다','0.options[1].note':'메뉴판에 “머그잔 또는 종이컵”이 적혀 있다'}},
 '휴대폰에서 고르고 키오스크에서 카드 내기':{
   setup:async z=>{await z.session({who:z.g,n:0,revision:8,lines:[AME]});z.at.first=z.at.cartId},
   before:{4:async z=>{const s=await z.k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});z.bind(z.id('ses',1),s.sessionId)}},
   ask:{0:z=>z.k.raw('POST',`/v1/devices/${z.k.id}/connect-refs`),6:z=>z.g.change({cartId:z.at.cartId,revision:8},{op:'CLEAR'}),
    14:async z=>{const s=await z.k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});await z.k.add(s,[AME]);const {connectRef}=await z.k.call('POST',`/v1/devices/${z.k.id}/connect-refs`);return z.g.raw('POST','/v1/handoffs',{cartId:z.at.first,expectedRevision:8,deviceId:z.k.id,connectRef})}}},
 'NFC가 없는 키오스크에 QR코드로 넘기기':{
   setup:async z=>{await z.session({who:z.g,n:0,revision:8,lines:[AME]});z.w.edit(db=>{db.devices[z.k.id].healthRevision=8})},
   before:{6:async z=>{const s=await z.k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});z.bind(z.id('ses',1),s.sessionId)}},
   ask:{9:async z=>{const {code}=await (async()=>{const g=await z.w.guest(),s=await g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',atStore:true}),c=await g.add(s,[AME]);return g.call('POST','/v1/handoff-codes',{cartId:c.cartId,expectedRevision:c.revision})})();
     const k2=await z.w.device();await z.w.pass(61e3);return k2.raw('POST','/v1/handoff-codes/claim',{sessionId:(await k2.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'})).sessionId,code})}},
   differs:{'1.voice.nlu':'더미의 말뜻은 서버의 규칙이 읽는다','1.voice.modelVersion':'내려받을 모델이 없다','1.voice.modelUrl':'내려받을 모델이 없다','1.voice.modelSha256':'내려받을 모델이 없다'}},
 '결제 결과를 모를 때':{setup:async z=>{const s=await z.session({lines:[AME]});z.o9=await z.order(s);await z.pay(z.o9,1,'CARD_READ','NO_RESULT')},ask:{1:z=>startRaw(z,z.o9)},
   differs:{'4.approvalNo':'요청에는 거래번호만 있다. 승인번호와 카드는 단말기만 안다','4.cardName':'위와 같다','4.maskedPan':'위와 같다'}},
 '물어보니 거래가 없을 때와 취소한 뒤 승인이 왔을 때':{
   setup:async z=>{
    const s2=await z.session({n:2,lines:[{itemId:'latte',options:{temp:['hot'],size:['m']},quantity:1}],lineIds:[1]}),o2=await z.order(s2,10),a2=await z.pay(o2,2);await z.k.call('POST',`/v1/orders/${o2.orderId}/payments/${a2.attemptId}/cancel`,{reason:'BACK'});await z.k.call('DELETE',`/v1/sessions/${s2.sessionId}?reason=HOME`);z.late={orderId:o2.orderId,attemptId:a2.attemptId};
    await z.pay(await z.order(await z.session({lines:[AME]})),1,'CARD_READ','NO_RESULT')},
   before:{3:z=>Object.assign(z.at,z.late),5:z=>{z.at.conflictId=z.last.body.conflicts[0].conflictId}}},
 '현금으로 내기':{setup:async z=>z.order(await z.session({lines:[AME]}))},
 '카드가 거절됐을 때':{setup:async z=>z.pay(await z.order(await z.session({lines:[AME]})),1,'CARD_READ')},
 '담은 뒤에 품절되거나 값이 바뀌었을 때':{
   setup:async z=>{z.s=await z.session({revision:8,lines:[AME]})},
   ask:{3:z=>place(z,z.s),4:async z=>{await z.kim.call('PUT',`${S}/stock/option:size:l`,{soldOut:false});
    const d=await z.o.call('GET',`${S}/catalog-draft`),e=d.items.find(i=>i.value.itemId==='ame');await z.o.call('PUT',`${S}/items/ame`,{...e.value,priceWon:e.value.priceWon+200},{headers:{'if-match':String(e.revision)}});await z.o.call('POST',`${S}/catalog/publish`,{expectedCatalogVersion:18});return place(z,z.s)}}},
 '필요한 것을 안 골랐을 때':{setup:async z=>{z.s=await z.session({revision:7})},ask:{2:z=>place(z,{...z.s,cart:{totalWon:4000}})}},
 '두 메뉴를 담고 하나만 바꾸기':{setup:z=>z.session({revision:8,lines:[AME]})},
 '직원 부르기':{setup:async z=>{z.s=await z.session()},
   ask:{6:async z=>{const h=await z.k.call('POST','/v1/help-requests',{kind:'HELP',step:'PAY',itemCount:2});z.again('hlp',1,h.helpId);await z.kim.call('POST',`/v1/help-requests/${h.helpId}/claim`);return z.kim.raw('POST',`/v1/help-requests/${h.helpId}/complete`)},
    7:async z=>{const h=await z.k.call('POST','/v1/help-requests',{kind:'HELP',step:'PAY',itemCount:2});z.again('hlp',1,h.helpId);return z.k.raw('POST',`/v1/help-requests/${h.helpId}/cancel`)}},
   before:{5:z=>z.k.call('DELETE',`/v1/sessions/${z.s.sessionId}?reason=HOME`)}},
 '취소하고 환불하기':{setup:async z=>{
   const o=await z.order(await z.session({lines:[AME]}));await z.pay(o,1,'CARD_READ','APPROVED');const at=`/v1/orders/${o.orderId}`;await z.tablet.call('POST',`${at}/acceptance`,{revision:3});await z.kim.call('POST',`${at}/transitions`,{to:'READY',expectedRevision:4});await z.kim.call('POST',`${at}/recalls`,{expectedRevision:5})}},
 '매장 배치 내보내기':{setup:z=>z.w.edit(db=>{const s=db.stores.coffee;s.layoutDraft={draftRevision:6,baseLayoutVersion:12,layout:z.w.contract.seeds.coffee.layout,updatedAt:z.w.now,updatedByName:null}}),headers:{0:()=>({'if-match':'6'})},ask:{5:z=>z.park.raw('POST',`${S}/layouts/publish`,{draftRevision:7,expectedLayoutVersion:12,catalogVersion:18})}},
 '키오스크 한 대만 멈추기':{setup:z=>z.beat('READY','ERROR'),ask:{4:z=>z.k.raw('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'})},before:{5:z=>z.beat('READY')}},
 '앱에서 수령했어요 누르기':{setup:async z=>{
   await z.w.member('01012345678',z.g);const reg=await z.g.call('POST','/v1/me/payment-methods');await z.w.pass(3000);const {paymentMethodId}=await z.g.call('GET',`/v1/me/payment-methods/registrations/${reg.registrationId}`);z.w.edit(db=>{db.cards[paymentMethodId].last4='8615'});
   const s=await z.session({who:z.g,lines:[AME]}),o=await z.g.call('POST','/v1/orders',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:s.cartRevision,expectedTotalWon:4000,fulfillment:'TAKEOUT'}),at=`/v1/orders/${o.orderId}`;z.bind(z.id('ord',9),o.orderId);z.at.orderId=o.orderId;
   const a=await z.g.call('POST',`${at}/payments`,{method:'APP_CARD',expectedAmountWon:4000,paymentMethodId});z.bind(z.id('att',1),a.attemptId);await z.w.pass(1500);await z.tablet.call('POST',`${at}/acceptance`,{revision:3})},
   differs:{'approvalNo':'체험 카드의 승인번호는 더미가 짓는다'}},
};
const place=(z,s)=>z.k.raw('POST','/v1/orders',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:s.cartRevision,expectedTotalWon:s.cart.totalWon,fulfillment:'TAKEOUT'}),startRaw=(z,o)=>z.k.raw('POST',`/v1/orders/${o.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:o.totalWon});

test('이야기 17개가 모두 여기 있다',()=>assert.deepEqual(Object.keys(STORIES).sort(),scenarios.map(s=>s.name).sort()));
for(const s of scenarios)test('이야기: '+s.name,async t=>tell(t,await play(s.name,STORIES[s.name])));

test('이야기의 본문이 모두 계약의 모양이다',()=>{
 const c=loadContract(),of=id=>c.ops.find(o=>o.id===id);let n=0;
 for(const s of scenarios)for(const [i,st] of s.steps.entries()){const at=`${s.name} ${i}`;
  if(st.request&&st.body!=null){assert.deepEqual(check(Object.values(of(st.request).body.types)[0],st.body,c.schemas),[],at);n++}
  if(st.response&&st.body!=null){assert.deepEqual(check(st.status<400?of(st.response).responses[st.status]:{$ref:'#/components/schemas/Error'},st.body,c.schemas),[],at);n++}}
 assert.ok(n>90,`${n}개`);
});
test('openapi.yaml 에 적힌 요청·답 예시가 모두 통과한다',()=>{
 const api=loadOpenapi(),c=loadContract(),bad=[];let n=0;const each=(content,at)=>{for(const m of Object.values(content||{}))for(const v of [m.example,...Object.values(m.examples||{}).map(e=>e.value)])if(v!==undefined){n++;const e=check(m.schema,v,c.schemas);if(e.length)bad.push([at,e])}};
 for(const o of Object.values(api.paths).flatMap(p=>Object.values(p))){each(o.requestBody?.content,o.operationId+' 요청');for(const [s,r] of Object.entries(o.responses))each(r.content,`${o.operationId} ${s}`)}
 assert.deepEqual(bad,[]);assert.ok(n>100,`${n}개`);
});
