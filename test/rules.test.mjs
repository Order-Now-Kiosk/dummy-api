/* 여러 번 눌러도, 결과를 몰라도, 늦게 와도, 시간이 지나도 돈과 주문이 어긋나지 않는지 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {world,orderOne,startCard,report,payOne} from './lib/world.mjs';

const S='/v1/stores/coffee',MIN=60e3,AME={itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1},ten=fn=>Promise.all(Array.from({length:10},fn));
const orders=w=>Object.values(w.db().orders),place=(k,s,cart,o)=>k.raw('POST','/v1/orders',{sessionId:s.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:cart.totalWon,fulfillment:'TAKEOUT'},o);
const start=(k,more={})=>k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK',fulfillment:'TAKEOUT',...more});

test('같은 키로 열 번 보내면 결과는 하나다',async()=>{
 const w=world(),k=await w.device(),s=await start(k),actionId=w.id('act');
 const adds=await ten(()=>k.call('POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId,expectedRevision:1,source:'TOUCH',lines:[AME]},{key:actionId}));assert.equal(new Set(adds.map(a=>JSON.stringify(a))).size,1);assert.equal(adds[0].itemCount,1);
 const made=await ten(()=>place(k,s,adds[0],{key:'same-order-key-01'}));assert.equal(orders(w).length,1);assert.ok(made.every(r=>r.status===201&&r.body.orderId===made[0].body.orderId));
 const paid=await ten(()=>startCard(k,made[0].body,{key:'same-payment-key-1'}));assert.equal(Object.keys(w.db().attempts).length,1);assert.equal(new Set(paid.map(a=>a.attemptId)).size,1);
 await ten(()=>report(k,made[0].body,paid[0],'APPROVED'));assert.equal(Object.values(w.db().stores.coffee.events).filter(e=>e.type==='order.paid').length,1);assert.equal(Object.keys(w.db().conflicts).length,0);
});
test('같은 키에 다른 내용이면 KEY_REUSED, 거절도 같은 답으로 기억한다',async()=>{
 const w=world(),k=await w.device(),{order}=await orderOne(k);
 await startCard(k,order,{key:'payment-key-number-1'});await k.fails('KEY_REUSED','POST',`/v1/orders/${order.orderId}/payments`,{method:'CASH',expectedAmountWon:4000},{key:'payment-key-number-1'});
 await k.fails('PAYMENT_IN_PROGRESS','POST',`/v1/orders/${order.orderId}/payments`,{method:'CASH',expectedAmountWon:4000},{key:'payment-key-number-2'});
 const [a]=Object.values(w.db().attempts);await k.call('POST',`/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`,{reason:'BACK'});
 await k.fails('PAYMENT_IN_PROGRESS','POST',`/v1/orders/${order.orderId}/payments`,{method:'CASH',expectedAmountWon:4000},{key:'payment-key-number-2'});
 const s=await start(k),actionId=w.id('act');await k.fails('INVALID_REQUEST','POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId,expectedRevision:1,source:'TOUCH',lines:[AME]},{key:'not-the-action-id-1'});
});
test('머리글이 빠지거나 모양이 다르면 어느 칸인지 알려 준다',async()=>{
 const w=world(),k=await w.device(),s=await start(k),fields=async(...a)=>(await k.fails('INVALID_REQUEST',...a)).errors.map(e=>e.field);
 assert.deepEqual(await fields('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'},{headers:{'idempotency-key':undefined}}),['Idempotency-Key']);
 assert.deepEqual(await fields('POST','/v1/sessions',{storeId:'coffee',channel:'TV',more:1}),['channel','more']);
 assert.deepEqual(await fields('POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId:w.id('act'),expectedRevision:1,source:'TOUCH',lines:[{...AME,quantity:'둘'}]}),['lines[0].quantity']);
 await w.as('kiosk').fails('UNAUTHENTICATED','GET',`${S}/catalog`);await (await w.guest()).fails('FORBIDDEN','GET',`${S}/orders`);await k.fails('FORBIDDEN','GET','/v1/stores/burger/catalog');
});

test('결과를 모르는 결제가 있으면 새 결제를 막고, 없던 거래로 밝혀지면 풀린다',async()=>{
 const w=world(),k=await w.device(),{order,cart}=await orderOne(k),a=await startCard(k,order),at=`/v1/orders/${order.orderId}/payments`;
 await report(k,order,a,'CARD_READ');await k.fails('CARD_ALREADY_READ','POST',`${at}/${a.attemptId}/cancel`,{reason:'BACK'});
 await w.pass(29e3);assert.equal((await k.call('GET',`${at}/${a.attemptId}`)).status,'PROCESSING');await w.pass(1e3);
 const lost=await k.call('GET',`${at}/${a.attemptId}`);assert.equal(lost.status,'UNKNOWN');assert.equal(Date.parse(lost.nextInquiryAt)-w.now,2000);
 for(const method of ['TERMINAL_CARD','CASH'])await k.fails('PAYMENT_IN_PROGRESS','POST',at,{method,expectedAmountWon:4000});
 assert.equal((await k.change(cart,{op:'CLEAR'})).body.code,'PAYMENT_IN_PROGRESS');await k.fails('PAYMENT_IN_PROGRESS','POST',`/v1/orders/${order.orderId}/cancel`,{reason:'LEFT'});
 await report(k,order,a,'NOT_FOUND');const b=await startCard(k,order);assert.notEqual(b.attemptId,a.attemptId);assert.equal(b.status,'AWAITING_CARD');
});
test('늦은 승인, 다른 금액, 같은 거래번호는 저절로 고치지 않고 매니저에게 남긴다',async()=>{
 const w=world(),k=await w.device(),{order}=await orderOne(k),a=await startCard(k,order);
 await k.call('POST',`/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`,{reason:'BACK'});for(let n=0;n<3;n++)assert.equal((await report(k,order,a,'APPROVED')).body.status,'CANCELLED');
 assert.equal((await k.call('GET',`/v1/orders/${order.orderId}`)).status,'PAYMENT_PENDING');
 const b=await startCard(k,order);await report(k,order,b,'APPROVED',{amountWon:400});assert.equal((await report(k,order,b,'APPROVED',{terminalTxId:'좋은 거래'})).body.status,'SUCCEEDED');
 const two=await orderOne(k),c=await startCard(k,two.order);assert.equal((await report(k,two.order,c,'APPROVED',{terminalTxId:'좋은 거래'})).body.status,'AWAITING_CARD');
 const {conflicts}=await (await w.staff('박점장')).call('GET',`${S}/payments/unresolved`);assert.deepEqual(conflicts.map(c=>c.kind).sort(),['AMOUNT_MISMATCH','DUPLICATE_TX','LATE_APPROVAL']);
});
test('시작한 단말기가 아닌 곳에서 온 결과로는 결제가 되지도, 끝나지도 않는다',async()=>{
 const w=world(),k=await w.device(),start=async terminalId=>{const {order,session}=await orderOne(k),a=await k.call('POST',`/v1/orders/${order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:order.totalWon,...(terminalId&&{terminalId})});return {order,session,a,send:async(result,at,more)=>(await report(k,order,a,result,{terminalId:at,...more})).body}};
 const open=()=>Object.values(w.db().conflicts).map(c=>[c.kind,c.terminalId,c.terminalTxId,c.status]);
 for(const [asked,own] of [['t7','t7'],[null,'t1']]){
  const p=await start(asked),before=open().length;assert.equal(p.a.terminalId,own);
  /* 다른 단말기의 중간 보고, 거절, 없음은 이 시도의 일이 아니다. 단말기를 바꿔 놓지도 않는다 */
  for(const result of ['CARD_READ','DECLINED','NO_RESULT','NOT_FOUND','TIMEOUT']){const r=await p.send(result,'t9');assert.deepEqual([r.status,r.terminalId],['AWAITING_CARD',own],result)}
  for(let i=0;i<2;i++)assert.deepEqual(Object.values(await p.send('APPROVED','t9',{terminalTxId:'X-'+own})).slice(3,6),['AWAITING_CARD',4000,own]);
  assert.deepEqual(open().slice(before),[['TERMINAL_MISMATCH','t9','X-'+own,'OPEN']]);assert.equal((await k.call('GET','/v1/orders/'+p.order.orderId)).status,'PAYMENT_PENDING');
  /* 카드를 읽은 뒤와 결과를 모를 때 물어본 답도 같다. 제 단말기의 승인은 된다 */
  assert.equal((await p.send('CARD_READ',own)).status,'PROCESSING');assert.equal((await p.send('APPROVED','t9',{terminalTxId:'Y-'+own})).status,'PROCESSING');
  await w.pass(30e3);assert.equal((await p.send('APPROVED','t9',{terminalTxId:'Z-'+own})).status,'UNKNOWN');assert.equal(open().length,before+3);
  const done=await p.send('APPROVED',own,{terminalTxId:'OK-'+own});assert.deepEqual([done.status,done.terminalId],['SUCCEEDED',own]);
  /* 거래번호는 단말기마다 매긴다. 끝난 뒤 다른 단말기에서 같은 번호로 온 것은 다른 승인이다 */
  await p.send('APPROVED',own,{terminalTxId:'OK-'+own});assert.equal(open().length,before+3);await p.send('APPROVED','t9',{terminalTxId:'OK-'+own});assert.deepEqual(open().at(-1),['LATE_APPROVAL','t9','OK-'+own,'OPEN'])}
});
test('단말기도 금액도 다른 승인은 단말기가 다른 것으로, 이미 쓴 거래번호면 그것으로 적는다. 매니저는 승인한 단말기를 본다',async()=>{
 const w=world(),k=await w.device(),used='TX-'+(await payOne(k)).attempt.attemptId,{order}=await orderOne(k),a=await startCard(k,order),send=more=>report(k,order,a,'APPROVED',more);
 for(const more of [{terminalId:'t9',amountWon:400,terminalTxId:'A'},{amountWon:400,terminalTxId:'B'},{amountWon:400,terminalTxId:used}]){const r=await send(more);assert.deepEqual([r.status,r.body.status],[200,'AWAITING_CARD'])}
 const {conflicts}=await (await w.staff('박점장')).call('GET',`${S}/payments/unresolved`);assert.deepEqual(conflicts.map(c=>[c.kind,c.terminalId,c.terminalTxId,c.amountWon]).sort(),[['AMOUNT_MISMATCH',a.terminalId,'B',400],['DUPLICATE_TX',a.terminalId,used,400],['TERMINAL_MISMATCH','t9','A',400]]);
});
test('단말기를 적지 않은 기기는 처음 보고한 단말기로 본다',async()=>{
 const w=world(),{code}=await (await w.owner()).call('POST',`${S}/device-codes`,{kind:'KIOSK',label:'새 키오스크'}),k=await w.device('coffee',code),{order}=await orderOne(k),a=await startCard(k,order);assert.equal(a.terminalId,null);
 assert.equal((await report(k,order,a,'CARD_READ',{terminalId:'t5'})).body.terminalId,'t5');assert.equal((await report(k,order,a,'APPROVED',{terminalId:'t6'})).body.status,'PROCESSING');assert.equal((await report(k,order,a,'APPROVED',{terminalId:'t5'})).body.status,'SUCCEEDED');
});
test('비밀번호를 다섯 번 틀리면 10분 막는다. 환불은 전액 한 번뿐이다',async()=>{
 const w=world(),k=await w.device();await w.dummy('PUT','control',{autopilot:false});const {order,attempt}=await payOne(k),m=await w.staff('박점장'),refund=(pin,amountWon=4000)=>['POST',`/v1/orders/${order.orderId}/refunds`,{attemptId:attempt.attemptId,amountWon,reason:'OTHER',pin}];
 await m.fails('INVALID_REQUEST',...refund('000000',1000));for(let n=0;n<4;n++)assert.equal((await m.fails('PIN_REJECTED',...refund('999999'))).retryAfterSec,undefined);
 assert.equal((await m.fails('PIN_REJECTED',...refund('999999'))).retryAfterSec,600);await m.fails('PIN_REJECTED',...refund('000000'));
 await w.pass(10*MIN);await m.call(...refund('000000'));await m.fails('REFUND_IN_PROGRESS',...refund('000000'));
});

test('시간이 지나면: 세션 30분, 토큰 15분, 넘기기 60초, 끊긴 기기 3분',async()=>{
 const w=world(),k=await w.device(),g=await w.guest(),park=await w.staff('박점장'),seen=await k.listen(`${S}/events`),s=await start(k),cart=await k.add(s,[AME]);
 await k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0',terminal:'READY',printer:'READY',nfc:'READY',qr:'READY',pendingResults:0});
 await k.call('DELETE',`/v1/sessions/${s.sessionId}?reason=HOME`);assert.equal((await k.change(cart,{op:'CLEAR'})).body.code,'SESSION_EXPIRED');await start(k);
 const app=await g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',atStore:true}),mine=await g.add(app,[AME]),{connectRef}=await k.call('POST',`/v1/devices/${k.id}/connect-refs`),h=await g.call('POST','/v1/handoffs',{cartId:mine.cartId,expectedRevision:mine.revision,deviceId:k.id,connectRef});
 const code=(await (async()=>{const g2=await w.guest(),a=await g2.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',atStore:true}),c=await g2.add(a,[AME]);return g2.call('POST','/v1/handoff-codes',{cartId:c.cartId,expectedRevision:c.revision})})()).code;
 await w.pass(60e3);assert.equal(seen.of('handoff.changed').at(-1).data.status,'EXPIRED');assert.equal((await g.call('GET',`/v1/carts/${mine.cartId}`)).lockedByHandoffId,null);
 await k.fails('HANDOFF_EXPIRED','POST',`/v1/handoffs/${h.handoffId}/claim`,{sessionId:(await start(k)).sessionId,connectRef});await k.fails('HANDOFF_EXPIRED','POST','/v1/handoff-codes/claim',{sessionId:(await start(k)).sessionId,code});
 await w.pass(2*MIN);assert.equal((await park.call('GET',`${S}/devices`)).devices.find(d=>d.deviceId===k.id).problem,'OFFLINE');
 await w.pass(12*MIN);assert.equal(seen.at(-1).closed,4401);await k.fails('UNAUTHENTICATED','GET',`${S}/catalog`);await k.login();
 const idle=await start(k),old=await k.add(idle,[AME]);await w.pass(14*MIN);await k.login();await w.pass(14*MIN);await k.login();await w.pass(2*MIN);assert.equal((await k.change(old,{op:'CLEAR'})).body.code,'SESSION_EXPIRED');
});
test('로그인을 새로 받은 답이 끊겼으면 60초 안에는 같은 것으로 한 번 더 받는다. 그 밖에 다시 쓰면 모두 끊는다',async()=>{
 const w=world(),renew=(m,refreshToken)=>m.raw('POST','/v1/auth/refresh',{refreshToken}),ok=async(m,t)=>{const r=await renew(m,t);assert.equal(r.status,200);return r.body},no=async(m,t)=>assert.equal((await renew(m,t)).body.code,'UNAUTHENTICATED'),me=async(m,token)=>{m.token=token;return (await m.raw('GET','/v1/me')).status};
 /* 답을 두 번 놓쳤다. 먼저 준 것은 버리고 마지막에 받은 것만 쓴다. 버린 것이 와도 로그인은 그대로다 */
 const a=await w.member('01011110000'),first=await ok(a,a.refreshToken);await w.pass(30e3);const second=await ok(a,a.refreshToken);await w.pass(30e3);const third=await ok(a,a.refreshToken);
 await no(a,first.refreshToken);await no(a,second.refreshToken);assert.equal(await me(a,third.accessToken),200);const next=await ok(a,third.refreshToken);
 /* 새것을 이미 썼는데 앞의 것이 또 왔다 */
 await no(a,a.refreshToken);await no(a,next.refreshToken);assert.equal(await me(a,next.accessToken),401);
 /* 60초는 처음 쓴 때부터 센다 */
 const b=await w.member('01022220000');await ok(b,b.refreshToken);await w.pass(40e3);const late=await ok(b,b.refreshToken);await w.pass(21e3);await no(b,b.refreshToken);await no(b,late.refreshToken);assert.equal(await me(b,late.accessToken),401);
 /* 쓴 때를 적지 않던 예전 판의 기록은 봐주지 않는다 */
 const c=await w.member('01033330000');await ok(c,c.refreshToken);w.edit(db=>{const r=db.refresh[c.refreshToken];delete r.usedAt;delete r.next});await no(c,c.refreshToken);
});
test('버전이 어긋나면 지금 버전을 알려 준다. 되돌리기는 그 사이 바뀌지 않은 것만 한다',async()=>{
 const w=world(),k=await w.device(),s=await start(k),one=await k.add(s,[AME]);
 assert.equal((await k.change({...one,revision:1},{op:'CLEAR'})).body.currentRevision,2);assert.equal((await place(k,s,{...one,revision:1})).body.code,'CART_CHANGED');assert.equal((await place(k,s,{...one,totalWon:3000})).body.code,'QUOTE_CHANGED');
 const two=await k.add(one,[AME]),back=(await k.change(two,{op:'UNDO',undoOf:two.lastChange.actionId})).body;assert.equal(back.lines[0].quantity,1);
 const gone=(await k.change(back,{op:'REMOVE',lineId:back.lines[0].lineId})).body;assert.equal((await k.change(gone,{op:'UNDO',undoOf:one.lastChange.actionId})).body.code,'UNDO_CONFLICT');
 assert.equal((await k.change(gone,{op:'ADD',lines:[{...AME,quantity:20},AME]})).body.code,'QUANTITY_LIMIT');assert.equal((await k.call('GET',`/v1/carts/${s.cartId}`)).itemCount,0);
});
test('개수를 넘으면 그 메뉴의 수로 말한다',async()=>{
 const w=world();w.contract.seeds.coffee.items.find(i=>i.itemId==='ame').maxQuantity=3;const k=await w.device(),s=await start(k),says=r=>[r.body.code,r.body.message],THREE=['QUANTITY_LIMIT','한 번에 3개까지 담을 수 있어요.'];
 assert.deepEqual(says(await k.change({cartId:s.cartId,revision:1},{op:'ADD',lines:[{...AME,quantity:4}]})),THREE);const cart=await k.add(s,[{...AME,quantity:3}]),actionId=w.id('act'),more=()=>k.raw('POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId,expectedRevision:cart.revision,source:'TOUCH',lines:[AME]},{key:actionId});
 /* 같은 요청을 다시 보내도 같은 말이다 */
 for(let i=0;i<2;i++)assert.deepEqual(says(await more()),THREE);
 await w.dummy('POST','fail',{operationId:'changeCart',code:'QUANTITY_LIMIT'});assert.equal((await k.change(cart,{op:'CLEAR'})).body.message,'한 번에 20개까지 담을 수 있어요.');
});
test('품절: 담을 때, 주문할 때, 결제할 때 막고 다음 영업일에 풀린다',async()=>{
 const w=world(),k=await w.device(),off=(key,soldOut=true)=>w.dummy('PUT','stock/coffee/'+key,{soldOut}),{order}=await orderOne(k);
 await off('option:size:l');assert.equal((await k.fails('SOLD_OUT','POST',`/v1/orders/${order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:4000})).diffs[0].optionId,'l');
 const s=await start(k);assert.equal((await k.change({cartId:s.cartId,revision:1},{op:'ADD',lines:[AME]})).body.code,'SOLD_OUT');await off('option:size:l',false);const cart=await k.add(s,[AME]);
 await off('item:ame');const e=(await place(k,s,cart)).body;assert.deepEqual([e.code,e.diffs[0].reason],['SOLD_OUT','SOLD_OUT']);assert.equal((await k.call('GET',`/v1/carts/${s.cartId}`)).lines[0].soldOut,true);
 const [{until}]=(await k.call('GET',`${S}/stock`)).stock;assert.equal(until,'2026-12-31T20:00:00.000Z');await w.pass(Date.parse(until)-w.now);await k.login();assert.deepEqual((await k.call('GET',`${S}/stock`)).stock,[]);
 assert.equal((await w.dummy('PUT','stock/burger/item:없음',{soldOut:true})).code,'INVALID_REQUEST');assert.equal((await w.dummy('PUT','stock/burger/item:nothing',{soldOut:true})).code,'NOT_FOUND');
 await w.dummy('PUT','stock/burger/item:cola',{soldOut:true});assert.ok((await w.dummy('GET','state')).stores.find(s=>s.storeId==='burger').soldOut.some(t=>t.startsWith('option:drink:')),'콜라가 품절이면 세트 음료의 콜라도');
});

test('자동 직원: 접수, 완성, 건네주기, 현금, 도움을 시계대로 한다',async()=>{
 const w=world(),k=await w.device(),{order}=await payOne(k),at=`/v1/orders/${order.orderId}`,status=async()=>(await k.call('GET',at)).status;
 await w.pass(1199);assert.equal(await status(),'ACCEPTANCE_PENDING');await w.pass(1);assert.equal(await status(),'ACCEPTED');await w.pass(20e3);assert.equal(await status(),'READY');await w.pass(180e3);assert.equal(await status(),'PICKED_UP');
 const {order:o2}=await orderOne(k),h=await k.call('POST','/v1/help-requests',{kind:'HELP',step:'PAY'});await k.call('POST',`/v1/orders/${o2.orderId}/payments`,{method:'CASH',expectedAmountWon:4000});
 const help=()=>w.db().help[h.helpId].status;await w.pass(4e3);assert.equal(help(),'COMING');await w.pass(4e3);assert.equal((await k.call('GET',`/v1/orders/${o2.orderId}`)).status,'ACCEPTANCE_PENDING');await w.pass(4e3);assert.equal(help(),'DONE');
});
test('잠들었다 깨도 밀린 일을 제때 한 것으로 차례로 한다',async()=>{
 const w=world(),k=await w.device(),t0=w.now,{order}=await payOne(k),seen=await k.listen(`${S}/events`);await w.pass(10*MIN);
 const o=await k.call('GET',`/v1/orders/${order.orderId}`);assert.equal(o.status,'PICKED_UP');assert.equal(Date.parse(o.acceptedAt)-t0,1200);assert.equal(Date.parse(o.readyAt)-t0,21200);assert.deepEqual(seen.map(e=>e.type).filter(t=>t.startsWith('order.')),['order.accepted','order.ready']);
});
test('자동 직원을 끄면 멈추고, 한 단계씩 넘길 수 있다. 접수가 30초 늦으면 직원 화면에 알린다',async()=>{
 const w=world(),k=await w.device(),t=await w.extra('STAFF_TABLET'),seen=await t.listen(`${S}/events`);await w.dummy('PUT','control',{autopilot:false});const {order}=await payOne(k);
 await w.pass(30e3);assert.equal((await k.call('GET',`/v1/orders/${order.orderId}`)).status,'ACCEPTANCE_PENDING');assert.equal(seen.of('order.paid').length,6);assert.equal(seen.of('order.acceptance_delayed').length,1);
 for(const want of ['ACCEPTED','READY','PICKED_UP'])assert.equal((await w.dummy('POST',`orders/${order.orderId}/advance`)).status,want);assert.equal((await w.dummy('POST',`orders/${order.orderId}/advance`)).code,'ORDER_STATE');
});

test('수령했어요: 나온 내 주문만, 다시 부른 뒤에도 되고, 직원이 먼저 눌렀어도 같은 답이다',async()=>{
 const w=world(),t=await w.extra('STAFF_TABLET'),board=await w.extra('DISPLAY','coffee','번호판'),kim=await w.staff('김직원',t),g=await w.member(),seen=await t.listen(`${S}/events`),shown=await board.listen(`${S}/events`);await w.dummy('PUT','control',{autopilot:false});
 await g.call('POST','/v1/me/payment-methods');await w.pass(3000);const {paymentMethods:[{paymentMethodId}]}=await g.call('GET','/v1/me/payment-methods');
 const make=async()=>{const {order}=await orderOne(g,{channel:'APP'});await g.call('POST',`/v1/orders/${order.orderId}/payments`,{method:'APP_CARD',expectedAmountWon:4000,paymentMethodId});await w.pass(1500);return order.orderId};
 const id=await make(),at=`/v1/orders/${id}`,next=()=>w.dummy('POST',`orders/${id}/advance`),pick=()=>['POST',at+'/pickup'];
 await g.fails('ORDER_STATE',...pick());await next();await g.fails('ORDER_STATE',...pick());await next();
 await (await w.guest()).fails('NOT_FOUND',...pick());await (await w.device()).fails('FORBIDDEN',...pick());await kim.fails('FORBIDDEN',...pick());
 const before=await g.call('GET',at);await kim.call('POST',at+'/recalls',{expectedRevision:before.revision});
 const done=await g.call(...pick());assert.deepEqual([done.status,done.revision,done.ticket.number],['PICKED_UP',before.revision+2,before.ticket.number]);
 for(const e of [seen,shown])assert.deepEqual(e.of('order.picked_up').map(e=>e.data),[{orderId:id,number:before.ticket.number}]);
 const b=await board.call('GET',`${S}/board`);assert.ok(![...b.ready.map(r=>r.number),...b.preparing,...b.waiting].includes(before.ticket.number));assert.ok(!(await g.call('GET','/v1/me/orders?active=true')).orders.length);
 assert.equal((await g.call(...pick())).revision,done.revision);assert.equal(seen.of('order.picked_up').length,1);
 const two=await make();for(let n=0;n<3;n++)await w.dummy('POST',`orders/${two}/advance`);assert.equal((await g.call('POST',`/v1/orders/${two}/pickup`)).status,'PICKED_UP');
});

test('소켓: 놓친 것부터 이어 받고, 남의 것은 오지 않는다',async()=>{
 const w=world(),k=await w.device(),k2=await w.device(),one=await k.listen(`${S}/events`),two=await k2.listen(`${S}/events`),g=await w.guest(),app=await g.listen('/v1/me/events?storeId=coffee');
 assert.equal(one[0].type,'snapshot');const {order}=await payOne(k);await w.pass(1200);const last=one.at(-1);assert.equal(last.type,'order.accepted');assert.equal(two.of('order.accepted').length,0);assert.equal(app.length,0);
 one.socket.close();await w.pass(20e3);const more=await k.listen(`${S}/events?after=${last.seq}`);assert.deepEqual(more.map(e=>[e.type,e.entityId]),[['order.ready',order.orderId]]);
 assert.equal((await k.listen(`${S}/events?after=99999`))[0].type,'snapshot');more.socket.receive('ping');assert.equal(more.at(-1),'pong');
 await w.pass(14*MIN-21e3);more.socket.receive(JSON.stringify({type:'auth',accessToken:await k.login()}));await w.pass(2*MIN);assert.equal(more.at(-1).closed,undefined);assert.equal(two.at(-1).closed,4401);
});
test('더미 조절: 일부러 실패, 문 닫기, 기능 끄기, 처음으로',async()=>{
 const w=world(),k=await w.device(),{order}=await orderOne(k);
 await w.dummy('POST','fail',{operationId:'startPayment',code:'INTERNAL',times:1});const body=['POST',`/v1/orders/${order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:4000},{key:'payment-key-number-1'}];await k.fails('INTERNAL',...body);assert.equal((await k.call(...body)).status,'AWAITING_CARD');
 await w.dummy('PUT','stores/coffee',{open:false});await k.fails('STORE_CLOSED','POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});
 const s=await w.dummy('PUT','stores/coffee',{open:true,capabilities:{cash:false,handoffWays:['QR']}});assert.deepEqual([s.capabilities.cash,s.capabilities.handoffWays],[false,['QR']]);const next=await orderOne(k);await k.fails('PAYMENT_METHOD_UNAVAILABLE','POST',`/v1/orders/${next.order.orderId}/payments`,{method:'CASH',expectedAmountWon:4000});
 assert.equal((await w.dummy('PUT','control',{acceptMs:'빨리'})).code,'INVALID_REQUEST');assert.equal((await w.dummy('POST','fail',{operationId:'없는것',code:'INTERNAL'})).code,'INVALID_REQUEST');
 await w.dummy('POST','reset');await k.fails('UNAUTHENTICATED','GET',`${S}/catalog`);await assert.rejects(k.login(),/DEVICE_REVOKED/);assert.equal((await w.dummy('GET','state')).orders.length,0);
});
