/* 시간이 지나면 일어나는 일. 할 때를 저장된 시각에서 셈하므로 잠들었다 깨도 밀린 것을 차례로 한다 */
import {timeCame} from './accepting.mjs';
import {endSessionNow,SESSION_MS} from './cart.mjs';
import {accept,ready,pickedUp,succeed,failAttempt,loseResult,newAttempt,readCard,placeOrder,nudge,finishRefund} from './orders.mjs';
import {closePending} from './handoff.mjs';
import {claimHelpAs,finishHelp} from './help.mjs';
import {setStockNow} from './menu.mjs';
import {setProblem,offlineAt} from './devices.mjs';
import {finishRegistration,registrationDue} from './app.mjs';

const RESULT_WAIT=30e3,PROVIDER_MS=1500,REFUND_MS=2000;

/** 다른 기기의 키오스크에서 냈다고 치고 주문과 결제를 만든다 */
function payElsewhere(x,h){
 h.payAt=null;const cart=x.db.carts[h.cartId],session=x.db.sessions[cart.sessionId];
 const o=placeOrder(x,cart,{...session,channel:'KIOSK'},{fulfillment:cart.fulfillment||'TAKEOUT',handoff:h,deviceId:h.deviceId,deviceLabel:h.deviceLabel}),a=newAttempt(x,o,{method:'TERMINAL_CARD',status:'AWAITING_CARD',terminalId:'t1',elsewhere:true});
 readCard(x,o,a);succeed(x,o,a,'bridge.approved',{terminalTxId:null,approvalNo:'00000000',cardName:'체험카드',maskedPan:'1234-56**-****-7890'});
}

function* dueJobs(db,realNow){
 const c=db.control,auto=c.autopilot;
 for(const o of Object.values(db.orders)){
  if(o.status==='ACCEPTANCE_PENDING'){if(auto)yield {at:o.paidAt+c.acceptMs,run:x=>accept(x,o)};yield {at:o.nudgeAt,run:x=>nudge(x,o,realNow)}}
  if(auto&&o.status==='ACCEPTED')yield {at:o.acceptedAt+c.readyMs,run:x=>ready(x,o)};
  if(auto&&o.status==='READY')yield {at:o.readyAt+c.pickupMs,run:x=>pickedUp(x,o)}}
 for(const a of Object.values(db.attempts)){const o=db.orders[a.orderId];
  if(a.status==='PROCESSING')yield a.method==='APP_CARD'?{at:a.createdAt+PROVIDER_MS,run:x=>a.willDecline?failAttempt(x,o,a,'provider.declined','LIMIT'):succeed(x,o,a,'provider.approved',{approvalNo:String(a.createdAt).slice(-8)})}:{at:a.readAt+RESULT_WAIT,run:x=>loseResult(x,o,a)};
  if(auto&&a.status==='AWAITING_CASH')yield {at:a.createdAt+c.cashMs,run:x=>succeed(x,o,a,'staff.cash_received')}}
 for(const r of Object.values(db.refunds)){const a=db.attempts[r.attemptId];if(r.status==='PENDING'&&(a.method==='APP_CARD'||a.elsewhere))yield {at:r.createdAt+REFUND_MS,run:x=>finishRefund(x,r,'provider.refunded','SUCCEEDED')}}
 for(const h of Object.values(db.handoffs)){
  if(h.status==='PENDING')yield {at:h.expiresAt,run:x=>closePending(x,h,'expired_60s','EXPIRED')};
  if(h.status==='CLAIMED'&&h.payAt)yield {at:h.payAt,run:x=>payElsewhere(x,h)}}
 for(const s of Object.values(db.sessions))if(s.status==='ACTIVE'){const cart=db.carts[s.cartId],held=s.ownerId&&cart.lockedBy;if(!held)yield {at:s.lastActiveAt+SESSION_MS,run:x=>endSessionNow(x,s,'EXPIRED','IDLE')}}
 if(auto)for(const r of Object.values(db.help)){
  if(r.status==='NEW')yield {at:r.createdAt+c.claimHelpMs,run:x=>claimHelpAs(x,r,'김직원')};
  if(r.status==='COMING'&&r.kind!=='CASH')yield {at:Math.max(r.claimedAt,r.createdAt+c.doneHelpMs),run:x=>finishHelp(x,r,'staff.complete')}}
 for(const s of Object.values(db.stores))if(s.acceptingAt)yield {at:s.acceptingAt,run:x=>timeCame(x,s)};
 for(const s of Object.values(db.stores))for(const t of Object.values(s.stock))if(t.soldOut&&t.until)yield {at:t.until,run:x=>setStockNow(x,s.storeId,t.targetKey,false)};
 for(const d of Object.values(db.devices))if(d.health&&!d.revokedAt&&d.problem!=='OFFLINE')yield {at:offlineAt(d),run:x=>setProblem(x,d,'OFFLINE')};
 for(const r of Object.values(db.registrations))if(r.status==='PENDING')yield {at:registrationDue(r),run:x=>finishRegistration(x,r)};
}
export function nextJob(db,realNow){let first=null;for(const j of dueJobs(db,realNow))if(!first||j.at<first.at)first=j;return first}
