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
