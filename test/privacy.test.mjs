/* 남기지 않기로 한 것: 가리지 않은 카드번호, 끝난 손님의 말 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {world,orderOne,startCard,report} from './lib/world.mjs';

const FULL=['1234-5678-9012-3456','1234567890123456','1234 5678 9012 3456','378282246310005'];
test('가린 카드번호만 받는다. 전체 번호는 거절하고 어디에도 남기지 않는다',async()=>{
 const w=world(),k=await w.device(),{order}=await orderOne(k),a=await startCard(k,order),url=`/v1/orders/${order.orderId}/payments/${a.attemptId}/result`,body={result:'APPROVED',amountWon:order.totalWon,terminalId:'t1',terminalTxId:'TX-1',approvalNo:'30012345'};
 const clean=()=>{const text=w.store.read().replace(/[- ]/g,'');for(const n of FULL)assert.ok(!text.includes(n.replace(/[- ]/g,'')),n+' 가 남았다')};
 /* 일부만 가린 것, 가린 표시가 없는 것도 전체 번호와 같이 다룬다 */
 const key=crypto.randomUUID();
 for(const maskedPan of [...FULL,'1234-5678-****-3456','1234-56**-**12-3456','****-****-***2-3456','1234-567*-****-3456','1234-56**-****-34567','7890','카드 1234','１２３４-５６７８-９０１２-３４５６',''])for(const result of ['APPROVED','CARD_READ','DECLINED']){
  const before=w.store.read(),e=await k.fails('INVALID_REQUEST','POST',url,{...body,result,maskedPan},{key});
  assert.equal(e.errors[0].field,'maskedPan');if(maskedPan)assert.ok(!JSON.stringify(e).includes(maskedPan));assert.equal(w.store.read(),before,maskedPan)}
 clean();
 /* 거절한 것은 기억하지 않으므로 가려서 같은 키로 다시 보내면 결과를 잃지 않는다 */
 const paid=await k.call('POST',url,{...body,maskedPan:'1234-56**-****-7890'},{key});assert.deepEqual([paid.status,paid.maskedPan],['SUCCEEDED','1234-56**-****-7890']);
});
test('끝난 결제에 뒤늦게 온 승인도 전체 번호는 적어 두지 않는다',async()=>{
 const w=world(),k=await w.device(),{order}=await orderOne(k),a=await startCard(k,order);await k.call('POST',`/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`,{reason:'BACK'});
 assert.equal((await report(k,order,a,'APPROVED',{maskedPan:FULL[0]})).body.code,'INVALID_REQUEST');assert.ok(!w.store.read().includes(FULL[0]));assert.deepEqual(w.db().conflicts,{});
 await report(k,order,a,'APPROVED',{maskedPan:'1234-56**-****-7890'});assert.equal(Object.values(w.db().conflicts)[0].maskedPan,'1234-56**-****-7890');
});
test('가린 모양: 앞 여섯 자리와 뒤 네 자리까지만 보인다. 모르면 null 이거나 뺀다',async()=>{
 for(const maskedPan of ['1234-56**-****-7890','****-****-****-7890','************7890','1234 56XX XXXX 7890','1234-56**-****-789*','3782-82****-*0005','●●●●-●●●●-●●●●-7890',null,undefined]){
  const w=world(),k=await w.device(),{order}=await orderOne(k),a=await startCard(k,order),r=await report(k,order,a,'APPROVED',maskedPan===undefined?{}:{maskedPan});assert.deepEqual([r.status,r.body.maskedPan],[200,maskedPan??null])}
});

/* 손님의 말. 메뉴판에 없는 낱말이라 상태에 보이면 손님이 한 말이 남은 것이다 */
const WORD='쌍화꿀단지',SAID=`아메리카노 하나 주고 ${WORD} 있어요?`,left=w=>w.store.read().split(WORD).length-1;
/** 글을 비운 것 말고는 처음 받은 답과 같다 */
function sameButBlank(again,first,path=''){
 if(typeof first==='string'&&again!==first)return assert.ok(['heardText','speak','title','text','askedText'].includes(path)&&!again,`${path}: ${first} → ${again}`);
 if(!first||typeof first!=='object')return assert.equal(again,first,path);
 assert.deepEqual(Object.keys(again),Object.keys(first));for(const k in first)sameButBlank(again[k],first[k],Array.isArray(first)?path:k);
}
/** 말로 주문하고 물음에 두 번 답하고 같은 말로 직원을 부른 손님 */
async function talked(){
 const w=world(),k=await w.device(),s=await k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'}),sent=[];
 const send=async(...a)=>{const key=crypto.randomUUID(),r=await k.raw(...a,{key});assert.ok(r.status<300);sent.push({a,key,r});return r.body};
 await w.dummy('PUT','control',{autopilot:false});let v=await k.say(s,SAID);
 while(v.next==='ASK')v=await send('POST',`/v1/voice/questions/${v.questionId}/answer`,{optionId:v.options[0].optionId});
 assert.equal(v.next,'ADD');assert.ok(v.then[0].title.includes(WORD));
 return {w,k,s,send,help:()=>send('POST','/v1/help-requests',{kind:'HELP',sessionId:s.sessionId,step:'MENU',askedText:SAID}),
  /** 같은 키로 다시 보내도 같은 답이 오고 그 말은 없다 */
  async replay(){assert.ok(sent.length);await k.login();for(const {a,key,r} of sent){const again=await k.raw(...a,{key});assert.equal(again.status,r.status);sameButBlank(again.body,r.body);assert.ok(!JSON.stringify(again.body).includes(WORD))}}};
}
for(const [how,end] of [['끝내면',({k,s})=>k.call('DELETE',`/v1/sessions/${s.sessionId}?reason=HOME`)],['30분 가만히 있으면',({w})=>w.pass(31*60e3)],['새로 시작하면',({k})=>k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'})]])
 test(`손님의 말: 세션을 ${how} 말로 주문의 답에서도 지운다`,async()=>{const c=await talked();assert.ok(left(c.w)>0);await end(c);assert.equal(left(c.w),0);await c.replay()});
test('손님의 말: 도움이 끝나면 부른 답과 간다고 한 답에서도 지운다',async()=>{
 for(const how of ['staff','customer']){
  const c=await talked(),{w,k,s}=c,h=await c.help(),again=await c.help();assert.equal(again.helpId,h.helpId);
  const staff=await w.staff(),key=crypto.randomUUID(),claim=()=>staff.call('POST',`/v1/help-requests/${h.helpId}/claim`,undefined,{key}),first=await claim();assert.equal(first.askedText,SAID);
  await k.call('DELETE',`/v1/sessions/${s.sessionId}?reason=HOME`);
  /* 손님이 떠나도 직원은 끝낼 때까지 무엇을 물었는지 본다. 기기의 답에는 없다 */
  assert.equal((await staff.call('GET','/v1/stores/coffee/help-requests')).helpRequests[0].askedText,SAID);await c.replay();
  if(how==='staff')await staff.call('POST',`/v1/help-requests/${h.helpId}/complete`);else await k.call('POST',`/v1/help-requests/${h.helpId}/cancel`);
  assert.equal(left(w),0,how);await c.replay();sameButBlank(await claim(),first)}
});
test('손님의 말: 쓰던 손님이 남아 있어도 도움이 끝나면 부른 답에서 지운다',async()=>{
 const c=await talked(),h=await c.help(),n=left(c.w);await c.k.call('POST',`/v1/help-requests/${h.helpId}/cancel`);
 assert.ok(!Object.values(c.w.db().receipts).some(r=>r.body?.helpId&&JSON.stringify(r).includes(WORD)));assert.ok(left(c.w)<n);
});
test('손님의 말: 도움이 끝나기 전에도 같은 요청의 기억에는 두지 않는다. 다시 보낸 직원에게는 도움에 남은 말을 보인다',async()=>{
 const c=await talked(),{w,k,s}=c,remembered=()=>Object.values(w.db().receipts).filter(r=>JSON.stringify(r).includes(WORD)).length,h=await c.help(),kim=await w.staff(),key=crypto.randomUUID(),url=`/v1/help-requests/${h.helpId}`,claim=()=>kim.call('POST',url+'/claim',undefined,{key}),first=await claim();
 await k.call('DELETE',`/v1/sessions/${s.sessionId}?reason=HOME`);assert.equal(remembered(),0);assert.deepEqual(await claim(),first);await c.replay();
 /* 손님이 떠난 뒤에 간다고 해도 남지 않는다 */
 const c2=await talked(),h2=await c2.help();await c2.k.call('DELETE',`/v1/sessions/${c2.s.sessionId}?reason=HOME`);assert.equal((await (await c2.w.staff()).call('POST',`/v1/help-requests/${h2.helpId}/claim`)).askedText,SAID);
 assert.equal(Object.values(c2.w.db().receipts).filter(r=>JSON.stringify(r).includes(WORD)).length,0);
 await kim.call('POST',url+'/complete');assert.equal(left(w),0);assert.deepEqual(await claim(),{...first,askedText:null});
});
test('손님의 말: 예전 판이 기억해 둔 직원의 답에서도 지운다',async()=>{
 const c=await talked(),h=await c.help();c.w.edit(db=>{Object.values(db.receipts).find(r=>r.body?.helpId).body.askedText=SAID});await c.w.pass(1);assert.ok(!Object.values(c.w.db().receipts).some(r=>r.body?.helpId&&JSON.stringify(r).includes(WORD)));assert.ok(h.askedText);
});
