/* 휴대폰에서 고른 것을 키오스크로 넘기기. NFC(연결 참조)와 QR코드(22자) */
import {priceSelection} from '../../contracts/price.mjs';
import {fail,clone} from './core.mjs';
import {newCode,randomInt,iso} from './util.mjs';
import {cartView,cartTotal,newCart,soldOutPart,kioskSession,touch} from './cart.mjs';
import {openOrder,liveAttempt,cancelUnpaid,HINT_SIZE} from './orders.mjs';
import {pack,unpack} from './packed-code.mjs';

const REF_MS=60e3,SKEW_MS=60e3,LIVE=['PENDING','CLAIMED'],EDITOR={PENDING:null,CLAIMED:'KIOSK',COMPLETED:null};

export function handoffView(x,h){
 const o=x.db.orders[h.currentOrderId];
 return {handoffId:h.handoffId,status:h.status,storeId:h.storeId,deviceId:h.deviceId,deviceLabel:h.deviceLabel,...(h.textLevel&&{textLevel:h.textLevel}),cart:h.paidCart||cartView(x,x.db.carts[h.cartId]),editableBy:h.status in EDITOR?EDITOR[h.status]:'APP',currentOrderId:o?.orderId??null,currentOrderStatus:o?.status??null,expiresAt:iso(h.expiresAt)};
}
const changed=(x,h)=>x.emit(h.storeId,'handoff.changed',h.handoffId,h.revision,['kiosk:'+h.deviceId,'owner:'+h.ownerId],{handoffId:h.handoffId,status:h.status,currentOrderId:h.currentOrderId});
export const pendingData=(x,h)=>{const c=x.db.carts[h.cartId];return {handoffId:h.handoffId,connectRef:h.connectRef,itemCount:c.lines.reduce((n,l)=>n+l.quantity,0),totalWon:cartTotal(c),expiresAt:iso(h.expiresAt)}};

const unlock=(x,h)=>{const c=x.db.carts[h.cartId];if(c.lockedBy===h.handoffId)Object.assign(c,{lockedBy:null,kioskSessionId:null});const s=x.db.sessions[c.sessionId];if(s?.status==='ACTIVE')touch(x,s)};
/** PENDING 이 받아지지 않고 끝났다 */
export function closePending(x,h,event,to){x.move('handoff',h,event,to);h.closedAt=x.now;unlock(x,h);changed(x,h)}
/** 휴대폰으로 되돌린다. 키오스크에서 고친 내용까지 돌아간다 */
export function releaseTo(x,h,event){
 x.move('handoff',h,event,'RELEASED');h.closedAt=x.now;h.currentOrderId=null;
 const kiosk=x.db.sessions[h.kioskSessionId],cart=x.db.carts[h.cartId];unlock(x,h);
 if(kiosk?.cartId===cart.cartId&&kiosk.status==='ACTIVE'){const own=newCart(x,kiosk);kiosk.cartId=own.cartId}
 changed(x,h);
}
export function completeHandoff(x,h){h.paidCart=cartView(x,x.db.carts[h.cartId]);x.move('handoff',h,'order.paid','COMPLETED');h.closedAt=x.now;unlock(x,h);h.paidCart.lockedByHandoffId=null;changed(x,h)}

function newHandoff(x,cart,device,fields){
 const h={handoffId:x.id('hof'),storeId:cart.storeId,cartId:cart.cartId,ownerId:cart.ownerId,deviceId:device.deviceId,deviceLabel:device.label,textLevel:null,connectRef:null,code:null,kioskSessionId:null,hint:null,currentOrderId:null,revision:1,createdAt:x.now,expiresAt:x.now+REF_MS,...fields};
 cart.lockedBy=h.handoffId;return x.db.handoffs[h.handoffId]=h;
}
/** 장바구니를 키오스크 세션에 붙인다 */
function attach(x,h,session){
 const cart=x.db.carts[h.cartId],own=x.db.carts[session.cartId];
 if(own!==cart)delete x.db.carts[own.cartId];
 session.cartId=cart.cartId;cart.kioskSessionId=session.sessionId;h.kioskSessionId=session.sessionId;h.claimedAt=x.now;
}
/** 넘기려는 장바구니가 앱에서 고칠 수 있는 상태인지 */
function sendable(x,body){
 const cart=x.db.carts[body.cartId];x.mine(cart,{owner:cart?.ownerId});
 if(cart.paid)fail('ALREADY_PAID');
 const s=x.db.sessions[cart.sessionId];if(s?.status==='ACTIVE')touch(x,s);return cart;
}
function checkLines(x,cart,body){
 if(body.expectedRevision!==cart.revision)fail('CART_CHANGED',{currentRevision:cart.revision});
 if(!cart.lines.length)fail('EMPTY_CART');
 const sold=cart.lines.filter(l=>soldOutPart(x,cart.storeId,l));
 if(sold.length)fail('SOLD_OUT',{diffs:sold.map(l=>{const p=soldOutPart(x,cart.storeId,l);return {lineId:l.lineId,itemId:l.itemId,reason:p.groupId?'OPTION_UNAVAILABLE':'SOLD_OUT',beforeWon:l.unitPriceWon*l.quantity,afterWon:null,...p}})});
 const o=openOrder(x,cart);if(o){if(liveAttempt(x,o))fail('ALREADY_PAID');cancelUnpaid(x,o,'customer.changed','CART_CHANGED')}
}
/** 키오스크 화면에 담은 메뉴가 있으면 받지 않는다 */
const busy=(x,deviceId)=>{const s=kioskSession(x,deviceId),c=s&&x.db.carts[s.cartId];return !!c?.lines.length||Object.values(x.db.handoffs).some(h=>h.deviceId===deviceId&&LIVE.includes(h.status))};
const handoffFor=(x,id)=>{const h=x.db.handoffs[id];return x.mine(h,{owner:h?.ownerId,deviceId:h?.deviceId})};

/** 다른 기기의 더미가 만든 QR코드를 풀어 장바구니를 만든다. 품절이어도 받는다. 그 줄의 soldOut 이 켜지고 키오스크가 주문 확인부터 보인다 */
function foreignCart(x,session,code){
 const storeId=session.storeId,catalog=x.catalog(storeId),data=x.env.crossDevice?null:unpack(code,{storeId,catalog,now:x.now});
 if(!data||data.ageMs>REF_MS+SKEW_MS||data.ageMs<-SKEW_MS)return null;
 const cart=newCart(x,{...session,ownerId:'gst_other_phone'});Object.assign(cart,{fulfillment:data.fulfillment,revision:data.lines.length+1});
 cart.lines=data.lines.map(l=>({lineId:x.id('lin'),...clone(l),unitPriceWon:priceSelection(catalog,l).unitPriceWon}));
 return {cart,textLevel:data.textLevel,hint:data.hint};
}

export const handoffHandlers={
 createConnectRef(x,{params}){
  if(x.who.id!==params.deviceId)fail('FORBIDDEN');const ref=newCode(),expiresAt=x.now+REF_MS;
  x.db.connectRefs[ref]={ref,deviceId:params.deviceId,expiresAt,usedAt:null};
  return [201,{connectRef:ref,url:`https://ordernow.example/k/${params.deviceId}?c=${ref}`,expiresAt:iso(expiresAt)}];
 },
 createHandoffCode(x,{body}){
  const cart=sendable(x,body);if(cart.lockedBy)fail('CART_LOCKED');checkLines(x,cart,body);
  const {db}=x,expiresAt=x.now+REF_MS,textLevel=body.textLevel??null;let code,hint=null;
  if(x.env.crossDevice)code=newCode();
  else{
   const busyHints=new Set(Object.values(db.orders).filter(o=>o.hint!=null&&['PAYMENT_PENDING','ACCEPTANCE_PENDING','ACCEPTED','READY'].includes(o.status)).map(o=>o.hint));
   hint=cart.hint??randomInt(HINT_SIZE);
   for(let i=0;i<HINT_SIZE;i++,hint=(hint+1)%HINT_SIZE){if(busyHints.has(hint))continue;code=pack({storeId:cart.storeId,catalog:x.catalog(cart.storeId,cart.catalogVersion),lines:cart.lines,fulfillment:cart.fulfillment,textLevel,hint,now:x.now});if(!code||!db.handoffCodes[code]?.usedAt)break}
   cart.hint=hint;
   if(!code){code=newCode();x.headers['x-dummy-note']='too-large'}
  }
  db.handoffCodes[code]={code,cartId:cart.cartId,cartRevision:cart.revision,ownerId:cart.ownerId,textLevel,hint,expiresAt,usedAt:null};
  return [201,{code,qrText:`ON1/${cart.storeId}/${code}`,expiresAt:iso(expiresAt)}];
 },
 claimHandoffCode(x,{body}){
  const {code}=body,w=x.who,before=Object.values(x.db.handoffs).find(h=>h.code===code&&h.deviceId===w.id&&h.kioskSessionId===body.sessionId);
  if(before)return [200,handoffView(x,before)];
  const s=x.db.sessions[body.sessionId];if(s?.deviceId!==w.id)fail('FORBIDDEN');
  if(s.status!=='ACTIVE')fail('INVALID_REQUEST',{errors:[{field:'sessionId',code:'INVALID_REQUEST',message:'끝난 세션이에요'}]});touch(x,s);
  if(busy(x,w.id))fail('DEVICE_BUSY');
  const c=x.db.handoffCodes[code];let cart,textLevel,hint;
  if(c){cart=x.db.carts[c.cartId];({textLevel,hint}=c);if(c.usedAt||c.expiresAt<=x.now||!cart||cart.storeId!==s.storeId||cart.revision!==c.cartRevision||cart.lockedBy||cart.paid)fail('HANDOFF_EXPIRED')}
  else{if(Object.values(x.db.handoffs).some(h=>h.code===code))fail('HANDOFF_EXPIRED');const f=foreignCart(x,s,code);if(!f)fail('HANDOFF_EXPIRED');({cart,textLevel,hint}=f)}
  if(c)c.usedAt=x.now;
  const h=newHandoff(x,cart,w.device,{status:'CLAIMED',code,textLevel,hint,expiresAt:c?.expiresAt??x.now+REF_MS});attach(x,h,s);changed(x,h);
  return [200,handoffView(x,h)];
 },
 createHandoff(x,{body}){
  const cart=sendable(x,body),live=cart.lockedBy&&x.db.handoffs[cart.lockedBy];
  if(live)return [201,handoffView(x,live)];
  checkLines(x,cart,body);
  const ref=x.db.connectRefs[body.connectRef],d=x.db.devices[body.deviceId];
  if(!ref||!d||d.revokedAt||ref.deviceId!==d.deviceId||ref.usedAt||ref.expiresAt<=x.now)fail('HANDOFF_EXPIRED');
  if(d.storeId!==cart.storeId)fail('DEVICE_MISMATCH');
  if(busy(x,d.deviceId))fail('DEVICE_BUSY');
  ref.usedAt=x.now;const h=newHandoff(x,cart,d,{status:'PENDING',connectRef:ref.ref,textLevel:body.textLevel??null});
  x.emit(h.storeId,'handoff.pending',h.handoffId,h.revision,['kiosk:'+d.deviceId],pendingData(x,h));
  return [201,handoffView(x,h)];
 },
 getHandoff(x,{params}){return [200,handoffView(x,handoffFor(x,params.handoffId))]},
 claimHandoff(x,{params,body}){
  const h=x.db.handoffs[params.handoffId];if(!h||h.storeId!==x.who.storeId)fail('NOT_FOUND');
  if(h.deviceId!==x.who.id||h.connectRef!==body.connectRef)fail('DEVICE_MISMATCH');
  if(h.kioskSessionId===body.sessionId)return [200,handoffView(x,h)];
  if(h.status==='EXPIRED')fail('HANDOFF_EXPIRED');if(h.status!=='PENDING')fail('HANDOFF_CLOSED');
  const s=x.db.sessions[body.sessionId];if(s?.deviceId!==x.who.id||s.status!=='ACTIVE')fail('NOT_FOUND');
  if(x.db.carts[s.cartId].lines.length)fail('DEVICE_BUSY');
  touch(x,s);x.move('handoff',h,'kiosk.claim','CLAIMED');attach(x,h,s);changed(x,h);return [200,handoffView(x,h)];
 },
 declineHandoff(x,{params}){const h=handoffFor(x,params.handoffId);if(h.status!=='PENDING')fail('HANDOFF_CLOSED');closePending(x,h,'kiosk.decline','DECLINED');return [200,handoffView(x,h)]},
 cancelHandoff(x,{params}){const h=handoffFor(x,params.handoffId);if(h.status!=='PENDING')fail('HANDOFF_CLOSED');closePending(x,h,'app.cancel','CANCELLED');return [200,handoffView(x,h)]},
 releaseHandoff(x,{params}){
  const h=handoffFor(x,params.handoffId);if(h.status==='COMPLETED')fail('ALREADY_PAID');if(h.status!=='CLAIMED')fail('HANDOFF_CLOSED');
  const o=openOrder(x,x.db.carts[h.cartId]),a=o&&liveAttempt(x,o);
  if(a&&a.status!=='AWAITING_CARD')fail('PAYMENT_IN_PROGRESS');
  if(a){x.move('handoff',h,'app.release','CLAIMED');x.emit(h.storeId,'handoff.release_requested',h.handoffId,h.revision,['kiosk:'+h.deviceId],{handoffId:h.handoffId,orderId:o.orderId,attemptId:a.attemptId});return [202,handoffView(x,h)]}
  if(o)cancelUnpaid(x,o,'customer.changed','HANDOFF_RELEASED');releaseTo(x,h,'app.release');return [200,handoffView(x,h)];
 },
};
/** 앱이 “키오스크가 읽었어요”를 눌렀다. 다른 기기의 키오스크가 받은 것으로 친다 */
export function claimedElsewhere(x,code){
 const c=x.db.handoffCodes[code],cart=x.db.carts[c?.cartId];if(!c||!cart)fail('NOT_FOUND');
 const before=Object.values(x.db.handoffs).find(h=>h.code===code);if(before)return handoffView(x,before);
 if(c.expiresAt<=x.now||cart.lockedBy||cart.paid||cart.revision!==c.cartRevision)fail('HANDOFF_EXPIRED');
 c.usedAt=x.now;const h=newHandoff(x,cart,{deviceId:x.id('dev'),label:'매장 키오스크'},{status:'CLAIMED',code,textLevel:c.textLevel,hint:c.hint,expiresAt:c.expiresAt,payAt:x.now+x.db.control.handoffPayMs});
 changed(x,h);return handoffView(x,h);
}
