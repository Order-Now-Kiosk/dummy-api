/* 지금 새 주문을 받는지. 정하는 곳은 src/engine/accepting.mjs 하나다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Ctx} from '../src/engine/core.mjs';
import {world,orderOne,startCard,report,START} from './lib/world.mjs';

const S='/v1/stores/coffee',MIN=60e3,HOUR=36e5,DAYS=['mon','tue','wed','thu','fri','sat','sun'],AME={itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1};
const at=(date,time='00:00')=>Date.parse(`${date}T${time}:00+09:00`),utc=(...a)=>new Date(at(...a)).toISOString(),every=(...list)=>Object.fromEntries(DAYS.map(d=>[d,list]));
const OPEN={open:true,reason:null,nextOpenAt:null},no=(reason,nextOpenAt=null)=>({open:false,reason,nextOpenAt});
/** 토큰은 15분이면 끝나므로 부를 때마다 새로 받는다 */
async function shop({start=START,kiosks=1}={}){
 const w=world({start}),ks=[];for(let i=0;i<kiosks;i++)ks.push(await w.device());const tablet=await w.extra('STAFF_TABLET'),g=await w.guest();
 const c={w,ks,k:ks[0],tablet,g,
  /** 점주가 매장 설정을 바꾼다 */
  async set(change){const o=await w.owner(),now=await o.call('GET',`${S}/settings`);return o.call('PUT',`${S}/settings`,{...now,...change},{headers:{'if-match':String(now.revision)}})},
  /** 다섯 곳이 모두 같은 답을 하는지 본다 */
  async says(want,{device=want}={}){
   for(const k of ks)await k.login();const beat=who=>who.call('POST',`/v1/devices/${who.id}/heartbeat`,{appVersion:'1.0.0'});
   assert.deepEqual((await beat(ks[0])).accepting,device);const phone=await w.guest(),find=async()=>(await phone.call('GET','/v1/stores?q=모은커피')).stores[0],{open,nextOpenAt}=await find();assert.deepEqual([open,nextOpenAt],[want.open,want.nextOpenAt]);
   const app=await phone.raw('POST','/v1/sessions',{storeId:'coffee',channel:'APP',atStore:true}),kiosk=await ks[0].raw('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});
   assert.deepEqual([app,kiosk].map(r=>r.body.code||'열림'),[want,device].map(a=>a.open?'열림':'STORE_CLOSED'))},
  async jump(...when){await w.pass(at(...when)-w.now)}};
 return c;
}
const heard=ear=>ear.of('accepting.changed').map(e=>e.data);

test('AC-14e 매장을 멈추면 누르지 않아도 알고, 새로고침해도 같고, 다시 열면 저절로 돌아온다',async()=>{
 const c=await shop(),ear=await c.k.listen(`${S}/events`),staff=await c.tablet.listen(`${S}/events`);await c.says(OPEN);
 await c.set({paused:true});assert.deepEqual(heard(ear),[no('STORE_PAUSED')]);assert.equal(ear.of('accepting.changed')[0].entityId,c.k.id);await c.says(no('STORE_PAUSED'));
 /* 값이 그대로면 보내지 않는다 */
 await c.set({pickupLabel:'1번 창구'});assert.equal(heard(ear).length,1);
 await c.set({paused:false});assert.deepEqual(heard(ear),[no('STORE_PAUSED'),OPEN]);assert.deepEqual(heard(staff),heard(ear));assert.deepEqual(staff.of('accepting.changed').map(e=>e.entityId),[c.tablet.id,c.tablet.id]);await c.says(OPEN);
});
test('AC-14e 영업시간이 끝나거나 쉬는 날이 되면 그 시각에 알린다. 주문하던 손님은 ‘결제하기’에서 안다',async()=>{
 const c=await shop({start:at('2027-01-05','21:50'),kiosks:2});await c.set({hours:every(['08:00','22:00']),closedDates:['2027-01-07']});
 const ear=await c.k.listen(`${S}/events`),made=await orderOne(c.k),card=await startCard(c.k,made.order),two=await orderOne(c.ks[1]),left=await c.g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',atStore:true}),cart=await c.g.add(left,[AME]);
 await c.w.pass(9*MIN+59e3);assert.deepEqual(heard(ear),[]);await c.w.pass(1e3);assert.deepEqual(heard(ear),[no('OUT_OF_HOURS',utc('2027-01-06','08:00'))]);assert.equal(ear.of('accepting.changed')[0].at,utc('2027-01-05','22:00'));
 await c.g.fails('STORE_CLOSED','POST','/v1/orders',{sessionId:left.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:cart.totalWon,fulfillment:'TAKEOUT'});
 await c.ks[1].fails('STORE_CLOSED','POST',`/v1/orders/${two.order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:4000});
 /* 카드를 기다리던 주문은 끝까지 한다 */
 await report(c.k,made.order,card,'APPROVED');await c.w.pass(1200);assert.equal((await c.k.call('GET',`/v1/orders/${made.order.orderId}`)).status,'ACCEPTED');
 await c.says(no('OUT_OF_HOURS',utc('2027-01-06','08:00')));
 /* 탭이 잠들었다 이틀 뒤에 깨도 지나간 때를 차례로 낸다 */
 await c.k.login();const again=await c.k.listen(`${S}/events`);await c.jump('2027-01-08','09:00');
 await c.k.login();const all=(await c.k.listen(`${S}/events?after=${again[0].seq}`)).of('accepting.changed');
 assert.deepEqual(all.map(e=>[e.at,e.data.reason,e.data.nextOpenAt]),[[utc('2027-01-06','08:00'),null,null],[utc('2027-01-06','22:00'),'OUT_OF_HOURS',utc('2027-01-08','08:00')],[utc('2027-01-07'),'CLOSED_DATE',utc('2027-01-08','08:00')],[utc('2027-01-08'),'OUT_OF_HOURS',utc('2027-01-08','08:00')],[utc('2027-01-08','08:00'),null,null]]);
 await c.says(OPEN);
});
test('AC-14f 한 대만 멈추면 그 손님은 번호까지 받고, 다음 손님부터 받지 않는다. 다른 한 대와 앱은 그대로다',async()=>{
 const c=await shop({kiosks:2}),{w,ks:[other,k]}=c,manager=await w.staff('박점장',c.tablet),ears=[await other.listen(`${S}/events`),await k.listen(`${S}/events`),await c.tablet.listen(`${S}/events`)],{session,cart}=await orderOne(k);
 const url=`/v1/devices/${k.id}`,off=await manager.call('PATCH',url,{paused:true});assert.deepEqual([off.paused,off.deviceId],[true,k.id]);assert.deepEqual(ears.map(heard),[[],[no('DEVICE_PAUSED')],[]]);
 const more=await k.add(cart,[AME]),order=await k.call('POST','/v1/orders',{sessionId:session.sessionId,cartId:more.cartId,expectedRevision:more.revision,expectedTotalWon:more.totalWon,fulfillment:'TAKEOUT'}),a=await startCard(k,order);await report(k,order,a,'APPROVED');await w.pass(1200);
 assert.ok((await k.call('GET',`/v1/orders/${order.orderId}`)).ticket.number);await k.call('DELETE',`/v1/sessions/${session.sessionId}?reason=DONE`);await k.fails('STORE_CLOSED','POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});await c.says(OPEN);
 /* 매장까지 멈추면 매장이 까닭이고, 매장을 다시 열어도 이 기기는 멈춘 채다 */
 await c.set({paused:true});await c.set({paused:false});assert.deepEqual(heard(ears[1]),[no('DEVICE_PAUSED'),no('STORE_PAUSED'),no('DEVICE_PAUSED')]);assert.deepEqual(heard(ears[0]),[no('STORE_PAUSED'),OPEN]);
 await manager.call('PATCH',url,{paused:false});assert.deepEqual(heard(ears[1]).at(-1),OPEN);await k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'});
});
test('기기 고치기: 매니저는 멈추기만, 이름과 자리와 단말기는 점주만. 키오스크만 멈춘다',async()=>{
 const c=await shop({kiosks:2}),{w,ks:[one,two],tablet}=c,o=await w.owner(),m=await w.staff('박점장',tablet),kim=await w.staff('김직원',tablet),url=d=>`/v1/devices/${d.id}`;
 await kim.fails('FORBIDDEN','PATCH',url(one),{paused:true});for(const body of [{label:'문 앞'},{place:null},{terminalId:'t9'},{paused:true,place:'문 앞'}])await m.fails('FORBIDDEN','PATCH',url(one),body);assert.equal(w.db().devices[one.id].paused,false);
 const d=await o.call('PATCH',url(one),{label:'문 앞 키오스크',place:'입구 왼쪽',terminalId:'t9'});assert.deepEqual([d.label,d.place,d.terminalId,d.paused],['문 앞 키오스크','입구 왼쪽','t9',false]);assert.equal((await o.call('PATCH',url(one),{label:d.label,place:null})).place,null);
 assert.equal((await o.fails('INVALID_REQUEST','PATCH',url(two),{label:d.label})).errors[0].field,'label');for(const paused of [true,false])assert.equal((await m.fails('INVALID_REQUEST','PATCH',url(tablet),{paused})).errors[0].field,'paused');
 await o.fails('NOT_FOUND','PATCH',`/v1/devices/${w.id('dev')}`,{paused:true});
 const {code}=await o.call('POST',`${S}/device-codes`,{kind:'KIOSK',label:'3번 키오스크',place:'계산대 옆',terminalId:'t3'}),three=await w.device('coffee',code);assert.deepEqual([three.device.place,three.device.paused],['계산대 옆',false]);
});
test('AC-15d 다음 월요일을 쉬는 날로 넣으면 그날만 받지 않고 다음에 여는 때를 알린다',async()=>{
 const c=await shop({start:at('2026-12-31','12:00')}),set=await c.set({hours:every(['08:00','22:00']),closedDates:['2026-12-25','2027-01-04']});assert.deepEqual(set.closedDates,['2027-01-04']);
 await c.jump('2027-01-03','23:00');await c.says(no('OUT_OF_HOURS',utc('2027-01-05','08:00')));
 await c.jump('2027-01-04','10:00');await c.says(no('CLOSED_DATE',utc('2027-01-05','08:00')));
 await c.jump('2027-01-05','08:00');await c.says(OPEN);await c.jump('2027-01-11','10:00');await c.says(OPEN);
 assert.deepEqual((await c.set({})).closedDates,[]);
});
test('다음에 여는 때: 자정을 넘는 영업시간, 없는 요일, 이어진 쉬는 날',async()=>{
 const c=await shop({start:at('2027-01-01','12:00')}),{w}=c,look=async(date,time,want)=>{await c.jump(date,time);await c.k.login();assert.deepEqual((await c.k.call('POST',`/v1/devices/${c.k.id}/heartbeat`,{appVersion:'1.0.0'})).accepting,want,`${date} ${time}`)};
 /* 금·토만 저녁 6시부터 다음 날 새벽 2시까지. 1월 8일 금요일은 쉰다 */
 await c.set({hours:{fri:[['18:00','02:00']],sat:[['18:00','02:00']]},closedDates:['2027-01-08']});
 await look('2027-01-01','17:59',no('OUT_OF_HOURS',utc('2027-01-01','18:00')));await look('2027-01-01','18:00',OPEN);await look('2027-01-02','01:59',OPEN);await look('2027-01-02','02:00',no('OUT_OF_HOURS',utc('2027-01-02','18:00')));
 await look('2027-01-03','01:00',OPEN);await look('2027-01-03','02:00',no('OUT_OF_HOURS',utc('2027-01-09','18:00')));await look('2027-01-08','20:00',no('CLOSED_DATE',utc('2027-01-09','18:00')));
 /* 쉬는 날 저녁에 열지 않았으므로 다음 날 새벽에도 열려 있지 않다 */
 await look('2027-01-09','01:00',no('OUT_OF_HOURS',utc('2027-01-09','18:00')));
 /* 하루에 두 번 열고, 쉬는 날이 이어진다 */
 await c.jump('2027-01-10','12:00');await c.set({hours:every(['08:00','11:00'],['17:00','00:00']),closedDates:['2027-01-12','2027-01-13']});
 await look('2027-01-10','12:00',no('OUT_OF_HOURS',utc('2027-01-10','17:00')));await look('2027-01-11','23:59',OPEN);await look('2027-01-12','00:00',no('CLOSED_DATE',utc('2027-01-14','08:00')));
 await c.set({hours:{}});await look('2027-01-13','00:00',no('CLOSED_DATE'));await look('2027-01-14','09:00',no('OUT_OF_HOURS'));
 /* 월요일만 여는데 월요일이 60번 모두 쉬는 날 */
 const mondays=Array.from({length:60},(_,i)=>new Date(Date.parse('2027-01-18')+i*7*864e5).toISOString().slice(0,10));await c.set({hours:{mon:[['08:00','22:00']]},closedDates:mondays});await look('2027-01-15','09:00',no('OUT_OF_HOURS',utc('2028-03-13','08:00')));
 for(const bad of [{hours:{mon:[['8시','22:00']]}},{hours:{mon:[['08:00','24:00']]}},{hours:{mon:[]}},{hours:{월:[['08:00','22:00']]}},{closedDates:['2027-02-30']}])await assert.rejects(c.set(bad),/INVALID_REQUEST/);
});
test('늘 여는 매장은 자정마다 알리지 않는다',async()=>{const c=await shop(),ear=await c.k.listen(`${S}/events`);assert.equal(c.w.db().stores.coffee.acceptingAt,null);await c.jump('2027-01-03','12:00');assert.deepEqual(heard(ear),[])});
test('넘기는 방법을 정할 때 멈춘 키오스크는 세지 않는다',async()=>{
 const c=await shop({kiosks:2}),{w,ks:[one,two]}=c,m=await w.staff('박점장',c.tablet),beat=(k,nfc)=>k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0',terminal:'READY',printer:'READY',nfc,qr:'READY',pendingResults:0});await beat(one,'NONE');
 assert.deepEqual((await beat(two,'READY')).capabilities.handoffWays,['QR','NFC']);await m.call('PATCH',`/v1/devices/${one.id}`,{paused:true});assert.deepEqual((await beat(two,'READY')).capabilities.handoffWays,['NFC','QR']);
 await m.call('PATCH',`/v1/devices/${two.id}`,{paused:true});assert.deepEqual((await beat(two,'READY')).capabilities.handoffWays,[]);
});
test('더미 조절: 문 닫기, 쉬는 날, 영업시간, 한 대 멈추기. 처음에는 밤에도 열려 있다',async()=>{
 const c=await shop({start:at('2027-01-01','03:00'),kiosks:2}),{w,k}=c,ear=await k.listen(`${S}/events`),put=body=>w.dummy('PUT','stores/coffee',body);await c.says(OPEN);
 assert.deepEqual((await put({open:false})).accepting,no('STORE_PAUSED'));await c.says(no('STORE_PAUSED'));assert.equal((await put({open:true})).open,true);
 assert.deepEqual((await put({closedDates:['2027-01-01']})).accepting,no('CLOSED_DATE',utc('2027-01-02')));await c.says(no('CLOSED_DATE',utc('2027-01-02')));assert.equal((await put({closedDates:[]})).open,true);
 assert.deepEqual((await put({hours:every(['08:00','22:00'])})).accepting,no('OUT_OF_HOURS',utc('2027-01-01','08:00')));assert.deepEqual((await put({hours:null})).hours,every(['00:00','00:00']));await c.says(OPEN);
 assert.equal((await w.dummy('PUT','devices/'+k.id,{paused:true})).paused,true);await c.says(OPEN,{device:no('DEVICE_PAUSED')});assert.equal((await w.dummy('GET','state')).devices.find(d=>d.deviceId===k.id).paused,true);await w.dummy('PUT','devices/'+k.id,{paused:false});
 assert.deepEqual(heard(ear).map(a=>a.reason),['STORE_PAUSED',null,'CLOSED_DATE',null,'OUT_OF_HOURS',null,'DEVICE_PAUSED',null]);
 for(const bad of [{open:'아니'},{paused:true},{hours:{mon:'늘'}},{hours:{mon:[['25:00','26:00']]}},{hours:{mon:[['00:00','24:00']]}},{hours:{월:[['08:00','22:00']]}},{closedDates:'오늘'}])assert.equal((await put(bad)).code,'INVALID_REQUEST',JSON.stringify(bad));
 assert.equal((await w.dummy('PUT','devices/'+c.tablet.id,{paused:true})).code,'INVALID_REQUEST');assert.equal((await w.dummy('PUT','devices/dev_x',{paused:true})).code,'NOT_FOUND');
});
test('예전 판이 저장한 상태를 그대로 이어 쓴다',async()=>{
 const old=JSON.parse(fs.readFileSync(new URL('./lib/old-state.json',import.meta.url))),w=world();w.store.write(JSON.stringify(old.db));
 const k=w.as('kiosk',new Ctx({},old.db,START).sign({sub:old.kioskId,kind:'DEVICE',storeId:'coffee',role:'KIOSK'},15*MIN).accessToken);k.id=old.kioskId;
 const beat=await k.call('POST',`/v1/devices/${k.id}/heartbeat`,{appVersion:'1.0.0'});assert.deepEqual(beat.accepting,OPEN);const ear=await k.listen(`${S}/events`);
 /* 하던 주문을 이어서 끝낸다 */
 const a=await startCard(k,old.order);await report(k,old.order,a,'APPROVED');await w.pass(1200);assert.ok((await k.call('GET',`/v1/orders/${old.order.orderId}`)).ticket.number);
 const o=await w.owner(),devices=(await o.call('GET',`${S}/devices`)).devices;assert.deepEqual(devices.map(d=>[d.place,d.paused]),[[null,false],[null,false]]);assert.deepEqual((await o.call('GET',`${S}/settings`)).closedDates,[]);
 /* 그때는 24:00 까지라고 적었다 */
 assert.deepEqual((await o.call('GET','/v1/stores/burger/settings')).hours,every(['00:00','00:00']));
 assert.equal((await w.device('coffee',old.deviceCode)).device.place,null);await o.call('PATCH',`/v1/devices/${k.id}`,{paused:true});await o.call('PATCH',`/v1/devices/${k.id}`,{paused:false});
 /* 그때 정해 둔 영업시간(08:00~22:00)이 끝나는 때도 안다 */
 k.token=new Ctx({},old.db,w.now).sign({sub:k.id,kind:'DEVICE',storeId:'coffee',role:'KIOSK'},24*HOUR).accessToken;const late=await k.listen(`${S}/events`);await w.pass(at('2026-12-31','22:00')-w.now);
 assert.deepEqual(heard(ear).map(a=>a.reason),['DEVICE_PAUSED',null]);assert.deepEqual(heard(late),[no('OUT_OF_HOURS',utc('2027-01-01','08:00'))]);
});
