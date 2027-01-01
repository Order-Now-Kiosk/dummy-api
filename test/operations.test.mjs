/* 계약의 모든 요청을 한 번 넘게 불러 정상 답을 받는다. 답의 모양은 world 가 계약과 견준다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {world,orderOne,startCard,report,payOne} from './lib/world.mjs';

const w=world(),S='/v1/stores/coffee',ins=()=>w.id('ins');
const V=n=>({headers:{'if-match':`"${n}"`}});

test('손님: 메뉴판, 장바구니, 주문, 결제',async()=>{
 const k=await w.device();
 for(const p of ['catalog','layout','stock'])await k.call('GET',`${S}/${p}`);
 const again=await k.raw('GET',`${S}/catalog`,null,{headers:{'if-none-match':(await k.raw('GET',`${S}/catalog`)).headers.etag}});assert.equal(again.status,304);
 await k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0',terminal:'READY',printer:'READY',nfc:'READY',qr:'READY',pendingResults:0});
 const {session,cart,order}=await orderOne(k);assert.equal((await k.call('GET',`/v1/carts/${cart.cartId}`)).totalWon,4000);
 const a=await startCard(k,order);await k.call('POST',`/v1/orders/${order.orderId}/payments/${a.attemptId}/cancel`,{reason:'BACK'});
 await k.call('POST',`/v1/orders/${order.orderId}/cancel`,{reason:'LEFT'});await k.call('DELETE',`/v1/sessions/${session.sessionId}?reason=HOME`);
 const p=await payOne(k),at=`/v1/orders/${p.order.orderId}`;
 assert.equal((await k.call('GET',at)).status,'ACCEPTANCE_PENDING');assert.equal((await k.call('GET',`${at}/payments/${p.attempt.attemptId}`)).status,'SUCCEEDED');
 const r=await k.call('GET',`${at}/receipt`);assert.equal(r.supplyWon+r.vatWon,4000);
 const s=await k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'}),v=await k.say(s,'아메리카노 주세요');
 assert.equal(v.next,'ASK');await k.call('POST',`/v1/voice/questions/${v.questionId}/answer`,{optionId:v.options[0].optionId});
});

test('직원: 접수, 번호, 다시 부르기, 도움, 현금, 품절',async()=>{
 const k=await w.device(),tablet=await w.extra('STAFF_TABLET'),kim=await w.staff('김직원',tablet),board=await w.extra('DISPLAY','coffee','번호판');
 await w.dummy('PUT','control',{autopilot:false});
 const seen=await tablet.listen(`${S}/events`),shown=await board.listen(`${S}/events`);w.used.add('openEvents');
 const {order}=await payOne(k),paid=seen.of('order.paid')[0],at=`/v1/orders/${order.orderId}`;assert.equal(paid.data.orderId,order.orderId);
 const o1=await tablet.call('POST',`${at}/acceptance`,{revision:paid.revision}),o2=await kim.call('POST',`${at}/transitions`,{to:'READY',expectedRevision:o1.revision});assert.equal(o2.ticket.counter,'2번 창구');
 assert.equal((await kim.call('POST',`${at}/recalls`,{expectedRevision:o2.revision})).recallCount,1);
 assert.equal((await board.call('GET',`${S}/board`)).ready.length,1);assert.ok(shown.of('order.recalled').length);
 assert.ok((await kim.call('GET',`${S}/orders?status=ACTIVE`)).orders.length);
 await kim.call('POST',`/v1/devices/${k.id}/commands`,{type:'REPRINT',orderId:order.orderId});

 const h=await k.call('POST','/v1/help-requests',{kind:'HELP',step:'PAY',askedText:'이거 어떻게 해요?'});assert.equal((await kim.call('GET',`${S}/help-requests`)).helpRequests[0].askedText,'이거 어떻게 해요?');
 assert.equal((await kim.call('POST',`/v1/help-requests/${h.helpId}/claim`)).assigneeName,'김직원');await kim.call('POST',`/v1/help-requests/${h.helpId}/complete`);
 const h2=await k.call('POST','/v1/help-requests',{kind:'BRING',step:'DONE'});await k.call('POST',`/v1/help-requests/${h2.helpId}/cancel`);

 const cash=await orderOne(k),a=await k.call('POST',`/v1/orders/${cash.order.orderId}/payments`,{method:'CASH',expectedAmountWon:4000});
 assert.equal((await kim.call('POST',`/v1/orders/${cash.order.orderId}/payments/${a.attemptId}/cash-received`,{receivedWon:5000})).changeWon,1000);
 await kim.call('PUT',`${S}/stock/item:latte`,{soldOut:true});await kim.call('PUT',`${S}/stock/item:latte`,{soldOut:false});
});

test('매니저: 결과 모르는 결제, 어긋난 결제, 환불, 하루 합계',async()=>{
 const k=await w.device(),park=await w.staff('박점장'),pin='000000';
 const lost=await orderOne(k),a=await startCard(k,lost.order);await report(k,lost.order,a,'CARD_READ');await report(k,lost.order,a,'NO_RESULT');
 assert.equal((await park.call('GET',`${S}/payments/unresolved`)).attempts.length,1);
 await park.call('POST',`/v1/orders/${lost.order.orderId}/payments/${a.attemptId}/resolve`,{outcome:'FAILED',note:'매출 내역에 없음',pin});
 await report(k,lost.order,a,'APPROVED');const {conflicts:[c]}=await park.call('GET',`${S}/payments/unresolved`);assert.equal(c.kind,'LATE_APPROVAL');
 assert.equal((await park.call('POST',`/v1/payment-conflicts/${c.conflictId}/resolve`,{action:'REFUND',note:'늦게 온 승인',pin})).status,'CLOSED');
 const {order,attempt}=await payOne(k),r=await park.call('POST',`/v1/orders/${order.orderId}/refunds`,{attemptId:attempt.attemptId,amountWon:4000,reason:'CUSTOMER_REQUEST',pin});
 assert.equal((await k.call('POST',`/v1/refunds/${r.refundId}/result`,{result:'REFUNDED',terminalTxId:'T-1'})).status,'SUCCEEDED');
 assert.equal((await park.call('GET',`${S}/reports/daily?businessDate=2026-12-31`)).refundedWon,4000);
 await w.as('kiosk').call('POST','/v1/webhooks/payments',{any:1});
});

test('휴대폰: 비회원, 회원, 넘기기, 카드, 자주 시킨 메뉴, 보내기',async()=>{
 const g=await w.guest(),k=await w.device();
 assert.equal((await g.call('GET','/v1/me')).guest,true);assert.equal((await g.call('PATCH','/v1/me',{screenLevel:3})).screenLevel,3);
 const i=ins();await g.call('PUT',`/v1/me/installations/${i}`,{platform:'ANDROID',pushToken:null,notificationsEnabled:false,appVersion:'1.0.0'});await g.call('DELETE',`/v1/me/installations/${i}`);
 assert.equal((await g.call('GET','/v1/stores?lat=35.1&lng=129.0')).stores.length,3);
 const s=await g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',fulfillment:'TAKEOUT',atStore:true}),cart=await g.add(s,[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]);
 const send=async()=>{const {connectRef}=await k.call('POST',`/v1/devices/${k.id}/connect-refs`);return {connectRef,h:await g.call('POST','/v1/handoffs',{cartId:cart.cartId,expectedRevision:cart.revision,deviceId:k.id,connectRef})}};
 const own=()=>k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});await own();
 let t=await send();await g.call('POST',`/v1/handoffs/${t.h.handoffId}/cancel`);
 t=await send();await k.call('POST',`/v1/handoffs/${t.h.handoffId}/decline`,{reason:'DEVICE_BUSY'});
 t=await send();await k.call('POST',`/v1/handoffs/${t.h.handoffId}/claim`,{sessionId:(await own()).sessionId,connectRef:t.connectRef});assert.equal((await g.call('GET',`/v1/handoffs/${t.h.handoffId}`)).editableBy,'KIOSK');
 assert.equal((await g.call('POST',`/v1/handoffs/${t.h.handoffId}/release`,{by:'APP'})).editableBy,'APP');
 const qr=await g.call('POST','/v1/handoff-codes',{cartId:cart.cartId,expectedRevision:cart.revision,textLevel:2});assert.equal((await k.call('POST','/v1/handoff-codes/claim',{sessionId:(await own()).sessionId,code:qr.code})).textLevel,2);

 const m=await w.member('01012345678',g);assert.deepEqual([m.me.guest,m.me.screenLevel],[false,3]);
 Object.assign(m,await m.call('POST','/v1/auth/refresh',{refreshToken:m.refreshToken}));m.token=m.accessToken;
 const live=await m.listen('/v1/me/events?storeId=coffee');w.used.add('openMyEvents');
 const reg=await m.call('POST','/v1/me/payment-methods');await w.pass(3000);const {paymentMethodId}=await m.call('GET',`/v1/me/payment-methods/registrations/${reg.registrationId}`);assert.equal((await m.call('GET','/v1/me/payment-methods')).paymentMethods[0].paymentMethodId,paymentMethodId);
 const {order}=await orderOne(m,{channel:'APP'});await m.call('POST',`/v1/orders/${order.orderId}/payments`,{method:'APP_CARD',expectedAmountWon:4000,paymentMethodId});await w.pass(1500);
 assert.ok(live.of('payment.changed').some(e=>e.data.status==='SUCCEEDED'));assert.equal((await m.call('GET','/v1/me/orders?active=true')).orders[0].orderId,order.orderId);
 for(let n=0;n<2;n++)await w.dummy('POST',`orders/${order.orderId}/advance`);
 assert.equal((await m.call('POST',`/v1/orders/${order.orderId}/pickup`)).status,'PICKED_UP');
 assert.equal((await m.call('GET','/v1/me/stores/coffee/usuals')).usuals[0].easyName,'아메리카노');
 await m.call('DELETE',`/v1/me/payment-methods/${paymentMethodId}`);
 const {code}=await m.call('POST','/v1/shares',{storeId:'coffee',lines:[{itemId:'latte',options:{temp:['hot'],size:['m']},quantity:2}]});assert.equal((await (await w.guest()).call('GET',`/v1/shares/${code}`)).lines[0].currentPriceWon,4500);
 await m.call('DELETE','/v1/me');assert.equal((await m.raw('GET','/v1/me')).status,401);
});

test('편집기: 배치',async()=>{
 const o=await w.owner(),k=await w.device(),seen=await k.listen(`${S}/events`),d=await o.call('GET',`${S}/layout-draft`),layout=structuredClone(d.layout);
 layout.color='#123456';const saved=await o.call('PUT',`${S}/layout-draft`,{layout},V(d.draftRevision));assert.deepEqual(saved.problems,[]);
 await o.fails('DRAFT_CHANGED','PUT',`${S}/layout-draft`,{layout},V(d.draftRevision));
 const {catalogVersion}=await k.call('GET',`${S}/catalog`),out=await o.call('POST',`${S}/layouts/publish`,{draftRevision:saved.draftRevision,expectedLayoutVersion:d.layout.layoutVersion,catalogVersion});
 assert.equal(seen.of('layout.published')[0].data.layoutVersion,out.layoutVersion);assert.equal((await k.call('GET',`${S}/layout`)).color,'#123456');
 await o.fails('LAYOUT_CHANGED','POST',`${S}/layouts/publish`,{draftRevision:saved.draftRevision,expectedLayoutVersion:d.layout.layoutVersion,catalogVersion});
 const list=(await o.call('GET',`${S}/layouts`)).layouts;assert.deepEqual(list.map(l=>l.current),[true,false]);
 const back=await o.call('POST',`${S}/layouts/${list[1].layoutVersion}/restore`,null,V(saved.draftRevision));assert.equal(back.layout.color,d.layout.color);
 const none=structuredClone(layout);none.blocks=none.blocks.filter(b=>b.type!=='menu');const bad=await o.call('PUT',`${S}/layout-draft`,{layout:none},V(back.draftRevision));assert.equal(bad.problems[0].code,'PROTECTED_AREA');
 await o.fails('PROTECTED_AREA','POST',`${S}/layouts/publish`,{draftRevision:bad.draftRevision,expectedLayoutVersion:out.layoutVersion,catalogVersion});
 await o.call('PUT',`${S}/layout-draft`,{layout:back.layout},V(bad.draftRevision));
});

test('편집기: 메뉴판, 쉬운 이름, CSV, 사진, 설정',async()=>{
 const o=await w.owner(),k=await w.device(),before=await k.call('GET',`${S}/catalog`),draft=()=>o.call('GET',`${S}/catalog-draft`);let d=await draft();assert.deepEqual([d.changed,d.problems],[false,[]]);
 const item=d.items.find(i=>i.value.itemId==='ame'),group=d.groups[0];
 assert.equal((await o.call('PUT',`${S}/items/ame`,{...item.value,priceWon:item.value.priceWon+200},V(item.revision))).revision,item.revision+1);
 await o.fails('DRAFT_CHANGED','PUT',`${S}/items/ame`,item.value,V(item.revision));
 await o.call('PUT',`${S}/option-groups/${group.value.groupId}`,group.value,V(group.revision));
 await o.call('PUT',`${S}/categories`,{categories:d.categories.value},V(d.categories.revision));await o.call('PUT',`${S}/alternatives`,{alternatives:d.alternatives.value},V(d.alternatives.revision));
 const label=(await o.call('GET',`${S}/easy-names`)).labels.find(l=>l.sourceKey==='item:latte');
 await o.fails('LABEL_CONFLICT','PUT',`${S}/easy-names/item:latte`,{label:'아메리카노'},V(label.revision));
 const blank=await o.call('PUT',`${S}/easy-names/item:latte`,{label:null},V(label.revision));assert.equal(blank.reviewStatus,'NEEDS_REVIEW');
 const [tip]=(await o.call('POST',`${S}/easy-names/suggest`,{})).labels;assert.equal(tip.proposedLabel,'우유 커피');await o.call('PUT',`${S}/easy-names/item:latte`,{label:tip.proposedLabel},V(tip.revision));
 const csv='itemId,name,priceWon,category,groupIds\nyuja,"유자차, 따뜻한",5000,'+d.categories.value[0].categoryId+',\nbad!,x,삼천,,',load=(dry,text)=>o.call('POST',`${S}/items/import?dryRun=${dry}`,text,{headers:{'content-type':'text/csv'}});
 const tried=await load(true,csv);assert.deepEqual([tried.added,tried.problems.map(p=>[p.line,p.field])],[1,[[3,'itemId'],[3,'priceWon']]]);
 assert.equal((await load(false,csv.split('\n').slice(0,2).join('\n'))).added,1);
 const p=await o.call('POST',`${S}/photos`,{fileName:'a.png',contentType:'image/png',bytes:1000,cupHeightMm:120});await w.dummy('PUT',p.uploadUrl.split('/__dummy/')[1]);
 await o.call('POST',`/v1/photos/${p.photo.photoId}/complete`);await w.pass(1500);assert.equal((await o.call('GET',`/v1/photos/${p.photo.photoId}`)).status,'READY');

 /* 공개하면 새 값이 되고, 담아 둔 장바구니는 옛 값으로 보이다가 주문할 때 바뀌었다고 알린다 */
 const s=await k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK',fulfillment:'TAKEOUT'}),cart=await k.add(s,[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]);
 const out=await o.call('POST',`${S}/catalog/publish`,{expectedCatalogVersion:before.catalogVersion}),now=await k.call('GET',`${S}/catalog`);assert.equal(now.catalogVersion,out.catalogVersion);assert.ok(now.items.some(i=>i.itemId==='yuja'));
 assert.equal((await k.call('GET',`${S}/catalog?version=${before.catalogVersion}`)).items.length,before.items.length);
 const e=await k.fails('QUOTE_CHANGED','POST','/v1/orders',{sessionId:s.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:4000,fulfillment:'TAKEOUT'});assert.deepEqual([e.diffs[0].beforeWon,e.diffs[0].afterWon],[4000,4200]);
 assert.equal((await k.call('POST','/v1/orders',{sessionId:s.sessionId,cartId:cart.cartId,expectedRevision:e.currentRevision,expectedTotalWon:4200,fulfillment:'TAKEOUT'})).totalWon,4200);

 const set=await o.call('GET',`${S}/settings`),seen=await k.listen(`${S}/events`),{revision,...rest}=set;
 const next=await o.call('PUT',`${S}/settings`,{...set,flags:{...set.flags,voice:false},cashEnabled:false},V(revision));assert.equal(next.revision,revision+1);assert.equal(seen.of('flags.changed')[0].data.voice,false);
 const beat=await k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0'});assert.deepEqual([beat.capabilities.voice,beat.capabilities.cash],[false,false]);
});

test('직원과 기기 관리',async()=>{
 const o=await w.owner(),{staffId}=await o.call('POST',`${S}/staff`,{displayName:'이직원',role:'STAFF',pin:'111111'});await o.call('PATCH',`/v1/staff/${staffId}`,{active:false});
 const k=await w.device(),seen=await k.listen(`${S}/events`);assert.ok((await o.call('GET',`${S}/devices`)).devices.some(d=>d.deviceId===k.id));
 assert.equal((await o.call('PATCH',`/v1/devices/${k.id}`,{place:'입구 왼쪽'})).place,'입구 왼쪽');
 await o.call('DELETE',`/v1/devices/${k.id}`);assert.equal(seen.at(-1).closed,4403);await k.fails('UNAUTHENTICATED','GET',`${S}/catalog`);await assert.rejects(k.login(),/DEVICE_REVOKED/);
});

test('계약의 요청을 하나도 빠뜨리지 않았다',()=>assert.deepEqual(w.contract.ops.map(o=>o.id).filter(id=>!w.used.has(id)),[]));
