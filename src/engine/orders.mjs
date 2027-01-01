/* 주문, 결제 시도, 접수, 번호, 환불. 상태는 states.json 에 있는 변화만 한다 */
import {priceSelection,visibleGroups} from '../../contracts/price.mjs';
import {fail,clone} from './core.mjs';
import {accepting} from './accepting.mjs';
import {iso,kst} from './util.mjs';
import {MIN_APP_VERSION} from './stores.mjs';
import {activeSession,cartTotal,labels,soldOutPart,touch,editable} from './cart.mjs';
import {newHelp,finishHelp} from './help.mjs';
import {completeHandoff,releaseTo} from './handoff.mjs';

const LIVE=['AWAITING_CARD','AWAITING_CASH','PROCESSING','UNKNOWN'],PAID=['ACCEPTANCE_PENDING','ACCEPTED','READY','PICKED_UP'];
const INQUIRY=[2,4,8,16,30];
export const HINT_BASE=600,HINT_SIZE=64;

export function checkVersion(x){const a=x.client.split('/')[1].split('.').map(Number),b=MIN_APP_VERSION.split('.').map(Number);for(let i=0;i<3;i++){if(a[i]>b[i])return;if(a[i]<b[i])fail('UPGRADE_REQUIRED')}}

/* ── 찾기 ── */
const attemptsOf=(x,order)=>Object.values(x.db.attempts).filter(a=>a.orderId===order.orderId);
export const liveAttempt=(x,order)=>attemptsOf(x,order).find(a=>LIVE.includes(a.status));
const paidAttempt=(x,order)=>attemptsOf(x,order).find(a=>a.status==='SUCCEEDED');
const refundsOf=(x,order)=>Object.values(x.db.refunds).filter(r=>r.orderId===order.orderId);
/** 이 장바구니로 만든, 아직 돈을 안 받은 주문 */
export const openOrder=(x,cart)=>Object.values(x.db.orders).find(o=>o.cartId===cart.cartId&&o.status==='PAYMENT_PENDING');
const orderFor=(x,id)=>{const o=x.db.orders[id];return x.mine(o,{owner:o?.ownerId,deviceId:o?.deviceId})};
const attemptFor=(x,params)=>{const o=orderFor(x,params.orderId),a=x.db.attempts[params.attemptId];return a?.orderId===o.orderId?[o,a]:fail('NOT_FOUND')};

/* ── 보여 주는 모양 ── */
function nextInquiry(x,a){
 if(a.status!=='UNKNOWN')return null;const s=(x.now-a.unknownAt)/1000,next=INQUIRY.find(t=>t>s)??30*(Math.floor(s/30)+1);
 return iso(a.unknownAt+next*1000);
}
export const attemptView=(x,a)=>({attemptId:a.attemptId,orderId:a.orderId,method:a.method,status:a.status,amountWon:a.amountWon,terminalId:a.terminalId,approvalNo:a.approvalNo,cardName:a.cardName,maskedPan:a.maskedPan,declineCode:a.declineCode,createdAt:iso(a.createdAt),finishedAt:iso(a.finishedAt),nextInquiryAt:nextInquiry(x,a)});
export const refundView=r=>({refundId:r.refundId,orderId:r.orderId,attemptId:r.attemptId,amountWon:r.amountWon,status:r.status,reason:r.reason,createdAt:iso(r.createdAt),finishedAt:iso(r.finishedAt)});
const conflictView=c=>({conflictId:c.conflictId,orderId:c.orderId,attemptId:c.attemptId,kind:c.kind,amountWon:c.amountWon,terminalId:c.terminalId,terminalTxId:c.terminalTxId,approvalNo:c.approvalNo,deviceLabel:c.deviceLabel,status:c.status,receivedAt:iso(c.receivedAt)});
export function orderView(x,o){
 const a=paidAttempt(x,o)||attemptsOf(x,o).at(-1),r=refundsOf(x,o).filter(r=>!r.conflictId||o.status==='CANCELLED').at(-1);
 return {orderId:o.orderId,storeId:o.storeId,storeLabel:x.storeLabel(o.storeId),channel:o.channel,fulfillment:o.fulfillment,status:o.status,revision:o.revision,lines:o.lines,totalWon:o.totalWon,payment:a?attemptView(x,a):null,refund:r?refundView(r):null,ticket:o.ticket,recallCount:o.recallCount,deviceLabel:o.deviceLabel,createdAt:iso(o.createdAt),paidAt:iso(o.paidAt),acceptedAt:iso(o.acceptedAt),readyAt:iso(o.readyAt)};
}

/* ── 이벤트 ── */
const kioskOf=o=>o.deviceId&&'kiosk:'+o.deviceId,ownerOf=o=>o.ownerId&&'owner:'+o.ownerId;
const paymentEvent=(x,o,a)=>x.emit(o.storeId,'payment.changed',a.attemptId,a.revision,[kioskOf(o),'staff',ownerOf(o)],{orderId:o.orderId,attemptId:a.attemptId,method:a.method,status:a.status,amountWon:a.amountWon,deviceLabel:o.deviceLabel});
function paidEvent(x,o){
 const groups=x.catalog(o.storeId,o.catalogVersion).groups,extra=l=>groups.flatMap(g=>g.options.filter(p=>l.options[g.groupId]?.includes(p.optionId)&&p.ticketNote).map(p=>p.ticketNote));
 x.emit(o.storeId,'order.paid',o.orderId,o.revision,['staff'],{orderId:o.orderId,deviceLabel:o.deviceLabel,channel:o.channel,fulfillment:o.fulfillment,totalWon:o.totalWon,paidAt:iso(o.paidAt),lines:o.lines.map(l=>({name:l.name,easyName:l.easyName,optionLabels:[...l.optionLabels,...extra(l)],quantity:l.quantity}))});
}
const terminalOf=t=>t.terminalTxId?{terminalTxId:t.terminalTxId,approvalNo:t.approvalNo||'',approvedOn:kst(t.approvedAt).slice(0,10)}:null;
function refundEvent(x,o,r){
 const data={refundId:r.refundId,orderId:o.orderId,status:r.status,amountWon:r.amountWon},a=x.db.attempts[r.attemptId],terminal=r.status==='PENDING'&&a.method==='TERMINAL_CARD'?terminalOf(r.conflictId?x.db.conflicts[r.conflictId]:a):null;
 x.emit(o.storeId,'refund.changed',r.refundId,r.revision,['staff',ownerOf(o)],{...data,terminal:null});
 if(a.deviceId)x.emit(o.storeId,'refund.changed',r.refundId,r.revision,['kiosk:'+a.deviceId],{...data,terminal});
}
/** 키오스크가 끊겼다 붙었을 때 단말기로 취소해야 하는 것 */
export const refundsToSend=(x,deviceId)=>Object.values(x.db.refunds).filter(r=>r.status==='PENDING'&&x.db.attempts[r.attemptId]?.deviceId===deviceId&&x.db.attempts[r.attemptId].method==='TERMINAL_CARD').map(r=>({refundId:r.refundId,orderId:r.orderId,amountWon:r.amountWon,terminal:terminalOf(r.conflictId?x.db.conflicts[r.conflictId]:x.db.attempts[r.attemptId])})).filter(r=>r.terminal);

/* ── 주문 ── */
/** 담은 줄을 지금 메뉴판과 견준다. 달라진 줄마다 앞뒤 금액과 까닭 */
function differences(x,cart){
 const now=x.catalog(cart.storeId),diffs=[];
 for(const l of cart.lines){
  const d={lineId:l.lineId,itemId:l.itemId,beforeWon:l.unitPriceWon*l.quantity,afterWon:null},item=now.items.find(i=>i.itemId===l.itemId&&i.active);
  if(!item){diffs.push({...d,reason:'ITEM_REMOVED'});continue}
  const sold=soldOutPart(x,cart.storeId,l);
  if(sold){diffs.push({...d,reason:sold.groupId?'OPTION_UNAVAILABLE':'SOLD_OUT',...sold});continue}
  const p=priceSelection(now,l);
  if(!p.ok||Object.keys(l.options).some(g=>!visibleGroups(now,l.itemId,l.options).some(v=>v.groupId===g))){diffs.push({...d,reason:'OPTION_UNAVAILABLE'});continue}
  if(p.unitPriceWon!==l.unitPriceWon)diffs.push({...d,reason:'PRICE_CHANGED',afterWon:p.lineAmountWon})}
 return diffs;
}
const has=(diffs,...reasons)=>diffs.some(d=>reasons.includes(d.reason));

export function placeOrder(x,cart,session,{fulfillment,handoff=null,deviceId=session.deviceId,deviceLabel}){
 const catalog=x.catalog(cart.storeId,cart.catalogVersion);
 const o={orderId:x.id('ord'),storeId:cart.storeId,cartId:cart.cartId,cartRevision:cart.revision,catalogVersion:cart.catalogVersion,sessionId:session.sessionId,channel:session.channel,deviceId,deviceLabel:deviceLabel??x.db.devices[deviceId]?.label??null,ownerId:handoff?.ownerId??session.ownerId,handoffId:handoff?.handoffId??null,fulfillment,status:'PAYMENT_PENDING',revision:1,
  lines:cart.lines.map((l,i)=>({lineNo:i+1,itemId:l.itemId,...labels(catalog,l.itemId,l.options),options:clone(l.options),quantity:l.quantity,unitPriceWon:l.unitPriceWon,lineAmountWon:l.unitPriceWon*l.quantity})),
  totalWon:cartTotal(cart),ticket:null,recallCount:0,hint:handoff?.hint??null,createdAt:x.now,paidAt:null,acceptedAt:null,readyAt:null,pickedUpAt:null,businessDate:x.businessDate(cart.storeId)};
 if(handoff)handoff.currentOrderId=o.orderId;
 return x.db.orders[o.orderId]=o;
}
export function cancelUnpaid(x,o,event,reason){
 x.move('order',o,event,'CANCELLED');o.cancelReason=reason;o.cancelledAt=x.now;
 x.emit(o.storeId,'order.cancelled',o.orderId,o.revision,[kioskOf(o),ownerOf(o)],{orderId:o.orderId,number:null,reason});
 const h=o.handoffId&&x.db.handoffs[o.handoffId];if(h?.currentOrderId===o.orderId)h.currentOrderId=null;
}

/* ── 결제 시도 ── */
export function newAttempt(x,o,fields){
 const a={attemptId:x.id('att'),orderId:o.orderId,storeId:o.storeId,revision:1,amountWon:o.totalWon,deviceId:o.deviceId,terminalId:null,terminalTxId:null,approvalNo:null,approvedAt:null,cardName:null,maskedPan:null,declineCode:null,createdAt:x.now,readAt:null,unknownAt:null,finishedAt:null,...fields};
 x.db.attempts[a.attemptId]=a;o.revision++;paymentEvent(x,o,a);return a;
}
const cashHelp=(x,o)=>Object.values(x.db.help).find(r=>r.kind==='CASH'&&r.orderId===o.orderId&&r.status!=='DONE');
export function cancelAttempt(x,o,a,event){
 x.move('paymentAttempt',a,event,'CANCELLED');a.finishedAt=x.now;paymentEvent(x,o,a);
 const h=a.method==='CASH'&&cashHelp(x,o);if(h)finishHelp(x,h,'auto_resolved');
}
export function readCard(x,o,a){x.move('paymentAttempt',a,'bridge.card_read','PROCESSING');a.readAt=x.now;paymentEvent(x,o,a)}
export function loseResult(x,o,a){x.move('paymentAttempt',a,'no_result','UNKNOWN');a.unknownAt=x.now;paymentEvent(x,o,a)}
export function failAttempt(x,o,a,event,declineCode=null){
 x.move('paymentAttempt',a,event,'FAILED');Object.assign(a,{declineCode,finishedAt:x.now});paymentEvent(x,o,a);
 /* 손님이 이미 떠났으면 주문도 닫고 휴대폰 장바구니를 돌려준다 */
 if(x.db.sessions[o.sessionId]?.status!=='ACTIVE'){cancelUnpaid(x,o,'session.ended','LEFT');const h=x.db.handoffs[o.handoffId];if(h?.status==='CLAIMED')releaseTo(x,h,'session.ended')}
}
export function succeed(x,o,a,event,paid={}){
 x.move('paymentAttempt',a,event,'SUCCEEDED');Object.assign(a,{approvedAt:x.now,...paid,finishedAt:x.now});
 x.move('order',o,'payment.succeeded','ACCEPTANCE_PENDING');Object.assign(o,{paidAt:x.now,nudges:0,nudgeAt:x.now+2000});
 const cart=x.db.carts[o.cartId],h=o.handoffId&&x.db.handoffs[o.handoffId],help=a.method==='CASH'&&cashHelp(x,o);
 if(h)completeHandoff(x,h);
 cart.status=o.channel==='KIOSK'&&!h?'ORDERED':'CLOSED';cart.paid=true;
 if(cart.status==='CLOSED')Object.assign(cart,{lines:[],lastChange:null,revision:cart.revision+1});
 if(help)finishHelp(x,help,'auto_resolved');
 paymentEvent(x,o,a);paidEvent(x,o);
}
/** 접수가 늦으면 2·4·8·16·30초, 이후 30초마다 같은 주문을 직원 화면에 다시 보낸다 */
export function nudge(x,o,realNow){
 o.nudges++;paidEvent(x,o);if(x.now-o.paidAt>=30e3)x.emit(o.storeId,'order.acceptance_delayed',o.orderId,o.revision,['staff'],{orderId:o.orderId,paidAt:iso(o.paidAt),attempts:o.nudges});
 const next=o.nudges<INQUIRY.length?o.paidAt+INQUIRY[o.nudges]*1000:x.now+30e3;o.nudgeAt=Math.max(next,realNow-30e3);
}

/* ── 접수와 번호 ── */
function nextNumber(x,o){
 const s=x.store(o.storeId),used=new Set(Object.values(x.db.orders).filter(p=>p.storeId===o.storeId&&p.ticket&&['ACCEPTED','READY'].includes(p.status)).map(p=>p.ticket.number));
 if(o.hint!=null&&!used.has(HINT_BASE+o.hint))return HINT_BASE+o.hint;
 const day=x.businessDate(o.storeId);if(s.businessDate!==day)Object.assign(s,{businessDate:day,lastNumber:s.businessDate?100:s.lastNumber});
 let n=s.lastNumber;do n=n>=999?101:n+1;while(used.has(n)||n>=HINT_BASE&&n<HINT_BASE+HINT_SIZE);
 return s.lastNumber=n;
}
const audience=o=>[kioskOf(o),'staff','display',ownerOf(o)];
const acceptedEvent=(x,o)=>x.emit(o.storeId,'order.accepted',o.orderId,o.revision,audience(o),{orderId:o.orderId,number:o.ticket.number,fulfillment:o.fulfillment});
export function accept(x,o){x.move('order',o,'staff_tablet.acked','ACCEPTED');o.acceptedAt=x.now;o.ticket={number:nextNumber(x,o),counter:o.bringTo||null};acceptedEvent(x,o)}
export function ready(x,o,counter){x.move('order',o,'staff.ready','READY');o.readyAt=x.now;o.ticket.counter=counter??o.bringTo??x.store(o.storeId).settings.pickupLabel;x.emit(o.storeId,'order.ready',o.orderId,o.revision,audience(o),{orderId:o.orderId,number:o.ticket.number,counter:o.ticket.counter})}
/** 직원이 건넸거나([event] staff.picked_up) 손님이 받았다고 눌렀다(customer.picked_up) */
export function pickedUp(x,o,event='staff.picked_up'){x.move('order',o,event,'PICKED_UP');o.pickedUpAt=x.now;x.emit(o.storeId,'order.picked_up',o.orderId,o.revision,['staff','display',ownerOf(o)],{orderId:o.orderId,number:o.ticket.number})}
export function board(x,storeId){
 const mine=Object.values(x.db.orders).filter(o=>o.storeId===storeId&&o.ticket),late=o=>x.now-o.readyAt>=600e3,on=mine.filter(o=>o.status==='READY').sort((a,b)=>a.readyAt-b.readyAt);
 return {preparing:mine.filter(o=>o.status==='ACCEPTED').sort((a,b)=>a.acceptedAt-b.acceptedAt).map(o=>o.ticket.number),ready:on.filter(o=>!late(o)).map(o=>({number:o.ticket.number,counter:o.ticket.counter,readyAt:iso(o.readyAt)})),waiting:on.filter(late).map(o=>o.ticket.number)};
}

/* ── 환불 ── */
export function checkPin(x,storeId,pin){
 const w=x.who,s=w.staff||Object.values(x.db.staff).find(s=>s.userId===w.id&&s.storeId===storeId);checkStaffPin(x,s,pin);
}
/** 5번 틀리면 10분 막는다 */
export function checkStaffPin(x,s,pin){
 if(s.lockedUntil>x.now)fail('PIN_REJECTED',{retryAfterSec:Math.ceil((s.lockedUntil-x.now)/1000)});
 if(s.pin!==pin){s.fails++;const locked=s.fails>=5;if(locked){s.fails=0;s.lockedUntil=x.now+600e3}fail('PIN_REJECTED',locked?{retryAfterSec:600}:{},true)}
 s.fails=0;
}
function newRefund(x,o,a,fields){const r={refundId:x.id('ref'),orderId:o.orderId,storeId:o.storeId,attemptId:a.attemptId,amountWon:a.amountWon,status:'PENDING',revision:1,conflictId:null,createdAt:x.now,finishedAt:null,...fields};x.db.refunds[r.refundId]=r;refundEvent(x,o,r);return r}
export function finishRefund(x,r,event,to){x.move('refund',r,event,to);r.finishedAt=x.now;refundEvent(x,x.db.orders[r.orderId],r)}

export const orderHandlers={
 createOrder(x,{body}){
  const s=activeSession(x,body.sessionId),cart=x.db.carts[body.cartId];x.mine(cart,{owner:cart?.ownerId,deviceId:x.db.sessions[cart?.kioskSessionId||cart?.sessionId]?.deviceId});
  if(cart.paid)fail('ALREADY_PAID');
  editable(x,cart);if(s.cartId!==cart.cartId)fail('INVALID_REQUEST',{errors:[{field:'cartId',code:'INVALID_REQUEST',message:'이 세션의 장바구니가 아니에요'}]});
  const h=body.handoffId?x.db.handoffs[body.handoffId]:null;
  if(body.handoffId&&!(h?.status==='CLAIMED'&&h.cartId===cart.cartId&&h.deviceId===x.who.id))fail('INVALID_REQUEST',{errors:[{field:'handoffId',code:'INVALID_REQUEST',message:'받은 인계가 아니에요'}]});
  if(body.expectedRevision!==cart.revision)fail('CART_CHANGED',{currentRevision:cart.revision});
  if(!cart.lines.length)fail('EMPTY_CART');
  if(!accepting(x,cart.storeId).open)fail('STORE_CLOSED');
  if(s.channel==='APP'&&!s.atStore&&!x.capabilities(cart.storeId).preorder)fail('PREORDER_UNAVAILABLE');
  const old=openOrder(x,cart);
  if(old&&old.cartRevision===cart.revision&&old.fulfillment===body.fulfillment&&old.totalWon===body.expectedTotalWon)return [200,orderView(x,old)];
  const diffs=differences(x,cart);
  if(has(diffs,'ITEM_REMOVED'))fail('MENU_CHANGED',{diffs,currentRevision:cart.revision});
  if(has(diffs,'SOLD_OUT','OPTION_UNAVAILABLE'))fail('SOLD_OUT',{diffs});
  if(diffs.length){
   /* 새 값으로 다시 매겨 둔다. 손님이 확인하고 다시 누르면 새 버전으로 온다 */
   cart.catalogVersion=x.store(cart.storeId).catalogVersion;for(const d of diffs){const l=cart.lines.find(l=>l.lineId===d.lineId);l.unitPriceWon=d.afterWon/l.quantity}
   cart.revision++;fail('QUOTE_CHANGED',{diffs,currentRevision:cart.revision},true)}
  if(body.expectedTotalWon!==cartTotal(cart))fail('QUOTE_CHANGED',{diffs:[],currentRevision:cart.revision});
  if(old){if(liveAttempt(x,old))fail('CART_CHANGED',{currentRevision:cart.revision});cancelUnpaid(x,old,'customer.changed','CART_CHANGED')}
  return [201,orderView(x,placeOrder(x,cart,s,{fulfillment:body.fulfillment,handoff:h||x.db.handoffs[cart.lockedBy]}))];
 },
 getOrder(x,{params}){return [200,orderView(x,orderFor(x,params.orderId))]},
 getReceipt(x,{params}){
  const o=orderFor(x,params.orderId),a=paidAttempt(x,o);if(!a)fail('ORDER_STATE');const supply=Math.round(o.totalWon/1.1);
  return [200,{orderId:o.orderId,storeName:x.storeLabel(o.storeId),businessNo:'000-00-00000',lines:o.lines.map(l=>({label:l.name,quantity:l.quantity,amountWon:l.lineAmountWon})),totalWon:o.totalWon,supplyWon:supply,vatWon:o.totalWon-supply,cardName:a.cardName,maskedPan:a.maskedPan,approvalNo:a.approvalNo,approvedAt:kst(a.approvedAt).slice(0,16).replace('T',' ')}];
 },
 cancelUnpaidOrder(x,{params,body}){
  const o=orderFor(x,params.orderId);if(PAID.includes(o.status))fail('ALREADY_PAID');if(o.status!=='PAYMENT_PENDING')fail('ORDER_STATE');
  if(liveAttempt(x,o))fail('PAYMENT_IN_PROGRESS');cancelUnpaid(x,o,'customer.changed',body.reason);return [200,orderView(x,o)];
 },
 startPayment(x,{params,body}){
  const o=orderFor(x,params.orderId),w=x.who,caps=x.capabilities(o.storeId),{method}=body;
  if(PAID.includes(o.status))fail('ALREADY_PAID');if(o.status!=='PAYMENT_PENDING')fail('ORDER_STATE');
  if(liveAttempt(x,o))fail('PAYMENT_IN_PROGRESS');
  if(!accepting(x,o.storeId).open)fail('STORE_CLOSED');
  const kiosk=w.kind==='DEVICE',card=method==='APP_CARD'&&x.db.cards[body.paymentMethodId];
  if(method==='APP_CARD'?kiosk||!caps.appPayment||card?.userId!==w.id||!card:!kiosk||method==='CASH'&&!caps.cash)fail('PAYMENT_METHOD_UNAVAILABLE');
  if(body.expectedAmountWon!==o.totalWon)fail('QUOTE_CHANGED',{diffs:[]});
  const cart=x.db.carts[o.cartId],diffs=cart.revision===o.cartRevision?differences(x,cart).filter(d=>d.reason==='SOLD_OUT'||d.optionId):[];
  if(diffs.length)fail('SOLD_OUT',{diffs});
  const s=x.db.sessions[o.sessionId];if(s?.status==='ACTIVE')touch(x,s);
  const a=method==='TERMINAL_CARD'?newAttempt(x,o,{method,status:'AWAITING_CARD',terminalId:body.terminalId??w.device.terminalId})
   :method==='CASH'?newAttempt(x,o,{method,status:'AWAITING_CASH'})
   :newAttempt(x,o,{method,status:'PROCESSING',deviceId:null,readAt:x.now,cardName:card.cardName,maskedPan:`****-****-****-${card.last4}`,willDecline:card.declines});
  if(method==='CASH')newHelp(x,w.device,{kind:'CASH',sessionId:o.sessionId,step:'PAY',amountWon:o.totalWon,itemCount:o.lines.reduce((n,l)=>n+l.quantity,0),orderId:o.orderId});
  return [202,attemptView(x,a)];
 },
 getPayment(x,{params}){return [200,attemptView(x,attemptFor(x,params)[1])]},
 reportPaymentResult(x,{params,body}){
  const [o,a]=attemptFor(x,params),{result,amountWon,terminalId,terminalTxId=null,approvalNo=null,approvedAt=null,cardName=null,maskedPan=null}=body;
  if(a.method!=='TERMINAL_CARD')fail('ORDER_STATE');
  const s=x.db.sessions[o.sessionId];if(s?.status==='ACTIVE')touch(x,s);
  const paid={terminalId,terminalTxId,approvalNo,approvedAt:approvedAt?Date.parse(approvedAt):x.now,cardName,maskedPan},live=LIVE.includes(a.status);
  /* 시작한 단말기의 결과만 이 시도의 것이다. 시작할 때 몰랐으면 처음 보고한 단말기로 정한다 */
  const ours=[null,terminalId].includes(a.terminalId),fits=ours&&amountWon===a.amountWon;
  if(result==='APPROVED'){
   if(a.status==='SUCCEEDED'&&ours&&a.terminalTxId===terminalTxId)return [200,attemptView(x,a)];
   const twice=terminalTxId&&Object.values(x.db.attempts).some(b=>b!==a&&b.storeId===a.storeId&&b.terminalId===terminalId&&b.terminalTxId===terminalTxId);
   const kind=twice?'DUPLICATE_TX':!live?'LATE_APPROVAL':!ours?'TERMINAL_MISMATCH':!fits?'AMOUNT_MISMATCH':null;
   if(kind){
    /* 저절로 고치지 않는다. 적어 두고 매니저가 정한다 */
    if(!Object.values(x.db.conflicts).some(c=>c.attemptId===a.attemptId&&c.terminalId===terminalId&&c.terminalTxId===terminalTxId)){const c={conflictId:x.id('cfl'),storeId:o.storeId,orderId:o.orderId,attemptId:a.attemptId,kind,amountWon,...paid,deviceLabel:x.who.device.label,status:'OPEN',receivedAt:x.now};x.db.conflicts[c.conflictId]=c}
    return [200,attemptView(x,a)]}
   if(a.status==='AWAITING_CARD')readCard(x,o,a);
   succeed(x,o,a,a.status==='UNKNOWN'?'inquiry.approved':'bridge.approved',paid);return [200,attemptView(x,a)]}
  if(!live||!fits)return [200,attemptView(x,a)];
  if(result==='TIMEOUT'&&a.status==='AWAITING_CARD'){cancelAttempt(x,o,a,'no_card_60s');return [200,attemptView(x,a)]}
  /* 카드를 읽었다는 알림이 빠지고 결과가 먼저 올 수 있다 */
  if(a.status==='AWAITING_CARD')readCard(x,o,a);
  a.terminalId=terminalId;
  if(result==='DECLINED')failAttempt(x,o,a,a.status==='UNKNOWN'?'inquiry.not_found':'bridge.declined',body.declineCode??null);
  else if(result==='NOT_FOUND'){if(a.status==='PROCESSING')loseResult(x,o,a);failAttempt(x,o,a,'inquiry.not_found')}
  else if(result!=='CARD_READ'&&a.status==='PROCESSING')loseResult(x,o,a);
  return [200,attemptView(x,a)];
 },
 cancelPayment(x,{params,body}){
  const [o,a]=attemptFor(x,params);
  if(a.status==='CANCELLED')return [200,attemptView(x,a)];
  if(a.status==='SUCCEEDED')fail('ALREADY_PAID');if(!a.status.startsWith('AWAITING'))fail('CARD_ALREADY_READ');
  cancelAttempt(x,o,a,a.method==='CASH'?'customer.back':{CART_CHANGED:'cart.changed',TIMEOUT:'no_card_60s'}[body.reason]||'customer.back');
  if(body.reason==='CART_CHANGED')cancelUnpaid(x,o,'customer.changed','CART_CHANGED');
  const h=x.db.handoffs[o.handoffId];
  if(body.reason==='HANDOFF_RELEASED'){cancelUnpaid(x,o,'customer.changed','HANDOFF_RELEASED');if(h?.status==='CLAIMED')releaseTo(x,h,'terminal.cancelled')}
  return [200,attemptView(x,a)];
 },
 confirmCash(x,{params,body}){
  const [o,a]=attemptFor(x,params);if(a.status!=='AWAITING_CASH')fail('ORDER_STATE');
  if(body.receivedWon<a.amountWon)fail('INVALID_REQUEST',{errors:[{field:'receivedWon',code:'INVALID_REQUEST',message:'받을 돈보다 적어요'}]});
  succeed(x,o,a,'staff.cash_received');return [200,{attempt:attemptView(x,a),changeWon:body.receivedWon-a.amountWon}];
 },
 resolvePayment(x,{params,body}){
  const [o,a]=attemptFor(x,params);checkPin(x,o.storeId,body.pin);if(a.status!=='UNKNOWN')fail('ORDER_STATE');a.resolvedBy=x.staffName(o.storeId);
  if(body.outcome==='SUCCEEDED')succeed(x,o,a,'manager.resolved',{terminalTxId:body.terminalTxId??null});else failAttempt(x,o,a,'manager.resolved_failed');
  return [200,attemptView(x,a)];
 },
 refundOrder(x,{params,body}){
  const o=orderFor(x,params.orderId);checkPin(x,o.storeId,body.pin);const a=x.db.attempts[body.attemptId],last=refundsOf(x,o).at(-1);
  if(a?.orderId!==o.orderId)fail('NOT_FOUND');
  if(last&&last.status!=='FAILED')fail('REFUND_IN_PROGRESS');
  if(a.status!=='SUCCEEDED'||!['ACCEPTANCE_PENDING','ACCEPTED','READY','CANCELLED'].includes(o.status))fail('ORDER_STATE');
  if(body.amountWon!==a.amountWon)fail('INVALID_REQUEST',{errors:[{field:'amountWon',code:'INVALID_REQUEST',message:'전액만 돌려줄 수 있어요'}]});
  if(o.status!=='CANCELLED'){x.move('order',o,'refund.requested','CANCELLED');Object.assign(o,{cancelledAt:x.now,cancelReason:body.reason});x.emit(o.storeId,'order.cancelled',o.orderId,o.revision,audience(o),{orderId:o.orderId,number:o.ticket?.number??null,reason:body.reason})}
  return [202,refundView(newRefund(x,o,a,{reason:body.reason}))];
 },
 reportRefundResult(x,{params,body}){
  const r=x.db.refunds[params.refundId],a=x.db.attempts[r?.attemptId];x.mine(r,{deviceId:a?.deviceId});
  const [event,to]={REFUNDED:['provider.refunded','SUCCEEDED'],REJECTED:['provider.rejected','FAILED'],CASH_RETURNED:['staff.cash_returned','SUCCEEDED']}[body.result];
  if(r.status===to)return [200,refundView(r)];
  if(r.status!=='PENDING'||(a.method==='CASH')!==(body.result==='CASH_RETURNED'))fail('ORDER_STATE');
  r.terminalTxId=body.terminalTxId??null;finishRefund(x,r,event,to);return [200,refundView(r)];
 },
 resolveConflict(x,{params,body}){
  const c=x.mine(x.db.conflicts[params.conflictId]);checkPin(x,c.storeId,body.pin);
  if(c.status==='CLOSED')return [200,conflictView(c)];
  const o=x.db.orders[c.orderId],a=x.db.attempts[c.attemptId];
  if(body.action==='REFUND'){if(refundsOf(x,o).some(r=>r.attemptId===a.attemptId&&r.status==='PENDING'))fail('REFUND_IN_PROGRESS');newRefund(x,o,a,{amountWon:c.amountWon,reason:c.kind,conflictId:c.conflictId})}
  Object.assign(c,{status:'CLOSED',action:body.action,note:body.note,resolvedBy:x.staffName(c.storeId)});return [200,conflictView(c)];
 },
 receivePaymentWebhook(){return [204]},
 listUnresolved(x,{params}){
  const here=t=>Object.values(x.db[t]).filter(r=>r.storeId===params.storeId),last=r=>refundsOf(x,x.db.orders[r.orderId]).at(-1)===r;
  return [200,{attempts:here('attempts').filter(a=>a.status==='UNKNOWN').map(a=>attemptView(x,a)),conflicts:here('conflicts').filter(c=>c.status==='OPEN').map(conflictView),unaccepted:here('orders').filter(o=>o.status==='ACCEPTANCE_PENDING'&&x.now-o.paidAt>30e3).map(o=>orderView(x,o)),failedRefunds:here('refunds').filter(r=>last(r)&&(r.status==='FAILED'||r.status==='PENDING'&&x.now-r.createdAt>600e3)).map(refundView)}];
 },
 listStoreOrders(x,{params,query}){
  const want=query.status||'ACTIVE',rank=['ACCEPTANCE_PENDING','ACCEPTED','READY'],list=Object.values(x.db.orders).filter(o=>o.storeId===params.storeId&&(want==='ACTIVE'?rank.includes(o.status):o.status===want&&o.paidAt)&&(!query.businessDate||o.businessDate===query.businessDate));
  return [200,{orders:list.sort((a,b)=>rank.indexOf(a.status)-rank.indexOf(b.status)||a.createdAt-b.createdAt).map(o=>orderView(x,o))}];
 },
 acceptOrder(x,{params}){const o=orderFor(x,params.orderId);if(['PAYMENT_PENDING','CANCELLED'].includes(o.status))fail('ORDER_STATE');if(o.status==='ACCEPTANCE_PENDING')accept(x,o);return [200,orderView(x,o)]},
 moveOrder(x,{params,body}){
  const o=orderFor(x,params.orderId),{to}=body;if(o.status===to)return [200,orderView(x,o)];
  if(o.status!=={READY:'ACCEPTED',PICKED_UP:'READY',ACCEPTED:'READY'}[to]||body.expectedRevision!==o.revision)fail('ORDER_STATE',{currentRevision:o.revision});
  if(to==='READY')ready(x,o,body.counter);else if(to==='PICKED_UP')pickedUp(x,o);else{x.move('order',o,'staff.undo_ready','ACCEPTED');o.readyAt=null;acceptedEvent(x,o)}
  return [200,orderView(x,o)];
 },
 /** 수령했어요. 직원이 다시 불러 revision 이 올랐어도 손님의 수령은 막지 않는다 */
 pickUpOrder(x,{params}){
  const o=orderFor(x,params.orderId);if(o.status!=='PICKED_UP'){if(o.status!=='READY')fail('ORDER_STATE',{currentRevision:o.revision});pickedUp(x,o,'customer.picked_up')}
  return [200,orderView(x,o)];
 },
 recallOrder(x,{params,body}){
  const o=orderFor(x,params.orderId);if(o.status!=='READY'||body.expectedRevision!==o.revision)fail('ORDER_STATE',{currentRevision:o.revision});
  x.move('order',o,'staff.recall','READY');o.recallCount++;x.emit(o.storeId,'order.recalled',o.orderId,o.revision,['staff','display',ownerOf(o)],{orderId:o.orderId,number:o.ticket.number,counter:o.ticket.counter,recallCount:o.recallCount});return [200,orderView(x,o)];
 },
 getBoard(x,{params}){return [200,board(x,params.storeId)]},
 getDailyReport(x,{params,query}){
  const day=Object.values(x.db.orders).filter(o=>o.storeId===params.storeId&&o.businessDate===query.businessDate&&o.paidAt),sum=m=>day.reduce((n,o)=>n+(m.includes(paidAttempt(x,o)?.method)?o.totalWon:0),0),done=day.filter(o=>o.acceptedAt);
  const back=Object.values(x.db.refunds).filter(r=>r.storeId===params.storeId&&r.status==='SUCCEEDED'&&x.businessDate(params.storeId,r.finishedAt)===query.businessDate).reduce((n,r)=>n+r.amountWon,0);
  return [200,{businessDate:query.businessDate,orders:day.length,cancelled:day.filter(o=>o.status==='CANCELLED').length,cardWon:sum(['TERMINAL_CARD','APP_CARD']),cashWon:sum(['CASH']),refundedWon:back,helpRequests:Object.values(x.db.help).filter(h=>h.storeId===params.storeId&&x.businessDate(params.storeId,h.createdAt)===query.businessDate).length,averageOrderSec:done.length?Math.round(done.reduce((n,o)=>n+o.acceptedAt-(x.db.sessions[o.sessionId]?.createdAt??o.createdAt),0)/done.length/1000):null}];
 },
};
