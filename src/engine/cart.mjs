/* 세션과 장바구니. 값과 판매 여부는 price.mjs 가 정한다 */
import {priceSelection,optionsKey} from '../../contracts/price.mjs';
import {fail,clone} from './core.mjs';
import {accepting} from './accepting.mjs';
import {TIMERS,MIN_APP_VERSION} from './stores.mjs';
import {cancelUnpaid,cancelAttempt,liveAttempt,openOrder,checkVersion} from './orders.mjs';
import {releaseTo} from './handoff.mjs';
import {helpEvent,finishHelp} from './help.mjs';

export const SESSION_MS=30*60e3;

/* ── 보여 주는 모양 ── */
export function labels(catalog,itemId,options){
 const item=catalog.items.find(i=>i.itemId===itemId),picked=item.groupIds.flatMap(id=>{const g=catalog.groups.find(g=>g.groupId===id);return g.options.filter(o=>options[id]?.includes(o.optionId))});
 return {name:item.name,easyName:item.easyName,optionLabels:picked.map(o=>o.name),easyOptionLabels:picked.map(o=>o.summaryName||o.easyName)};
}
export function soldOutPart(x,storeId,line){
 const sold=k=>x.store(storeId).stock[k]?.soldOut;if(sold('item:'+line.itemId))return {};
 for(const g in line.options)for(const o of line.options[g])if(sold(`option:${g}:${o}`))return {groupId:g,optionId:o};
 return null;
}
export const cartTotal=cart=>cart.lines.reduce((n,l)=>n+l.unitPriceWon*l.quantity,0);
export function cartView(x,cart){
 const catalog=x.catalog(cart.storeId,cart.catalogVersion);
 return {cartId:cart.cartId,storeId:cart.storeId,revision:cart.revision,fulfillment:cart.fulfillment,
  lines:cart.lines.map(l=>({lineId:l.lineId,itemId:l.itemId,...labels(catalog,l.itemId,l.options),options:l.options,quantity:l.quantity,unitPriceWon:l.unitPriceWon,lineAmountWon:l.unitPriceWon*l.quantity,soldOut:!!soldOutPart(x,cart.storeId,l)})),
  itemCount:cart.lines.reduce((n,l)=>n+l.quantity,0),totalWon:cartTotal(cart),lastChange:cart.lastChange,lockedByHandoffId:cart.lockedBy};
}

/* ── 세션 ── */
export function newCart(x,session){const cartId=x.id('crt');return x.db.carts[cartId]={cartId,storeId:session.storeId,sessionId:session.sessionId,kioskSessionId:null,ownerId:session.ownerId,catalogVersion:session.catalogVersion,fulfillment:null,revision:1,status:'OPEN',lines:[],lastChange:null,lockedBy:null}}
export const kioskSession=(x,deviceId)=>Object.values(x.db.sessions).find(s=>s.deviceId===deviceId&&s.status==='ACTIVE');
export const touch=(x,session)=>{session.lastActiveAt=x.now};
export function activeSession(x,sessionId){
 const s=x.db.sessions[sessionId];x.mine(s,{owner:s?.ownerId,deviceId:s?.deviceId});
 if(s.status!=='ACTIVE')fail('SESSION_EXPIRED');touch(x,s);return s;
}
function sessionView(x,s){const cart=x.db.carts[s.cartId];return {sessionId:s.sessionId,storeId:s.storeId,channel:s.channel,cartId:s.cartId,cartRevision:cart.revision,catalogVersion:s.catalogVersion,layoutVersion:s.layoutVersion,catalogUrl:`/v1/stores/${s.storeId}/catalog?version=${s.catalogVersion}`,layoutUrl:`/v1/stores/${s.storeId}/layout?version=${s.layoutVersion}`,capabilities:x.capabilities(s.storeId),timers:TIMERS,expiresAt:x.at(s.lastActiveAt+SESSION_MS)}}

/** 손님이 떠났다. 카드를 읽기 전이면 거두고, 읽은 뒤면 결과가 나올 때까지 주문을 둔다 */
export function endSessionNow(x,s,status,reason){
 Object.assign(s,{status,endReason:reason,endedAt:x.now});const cart=x.db.carts[s.cartId],order=openOrder(x,cart);
 if(order){const a=liveAttempt(x,order);if(a?.status.startsWith('AWAITING'))cancelAttempt(x,order,a,'customer.back');if(!liveAttempt(x,order))cancelUnpaid(x,order,'session.ended','LEFT')}
 const h=cart.lockedBy&&x.db.handoffs[cart.lockedBy];
 if(s.deviceId&&h?.status==='CLAIMED'&&!openOrder(x,cart))releaseTo(x,h,'session.ended');
 for(const r of Object.values(x.db.help))if(r.sessionId===s.sessionId&&r.status!=='DONE'){
  if(r.kind==='CASH'&&!liveAttempt(x,order))finishHelp(x,r,'auto_resolved');
  else{x.move('helpRequest',r,'session.ended',r.status);r.customerLeft=true;helpEvent(x,r)}}
 for(const q of Object.values(x.db.questions))if(q.sessionId===s.sessionId)delete x.db.questions[q.questionId];
 if(s.deviceId)x.forgetWords(s.deviceId);
 if(cart.sessionId===s.sessionId&&cart.status==='OPEN'&&!openOrder(x,cart)){cart.status='CLOSED';cart.lines=[]}
}

/* ── 장바구니 명령 ── */
const PRICE_ERRORS=[['INVALID_REQUEST','INVALID_REQUEST'],['ITEM_NOT_FOUND','NOT_FOUND'],['OPTION_NOT_FOUND','OPTION_UNAVAILABLE'],['OPTION_LIMIT','OPTION_UNAVAILABLE'],['OPTION_REQUIRED','OPTION_REQUIRED'],['SOLD_OUT','SOLD_OUT'],['QUANTITY_LIMIT','QUANTITY_LIMIT']];
export function priced(x,cart,selection,at){
 const catalog=x.catalog(cart.storeId,cart.catalogVersion),item=catalog.items.find(i=>i.itemId===selection.itemId);
 const p=item&&!item.active?{ok:false,errors:[{field:'itemId',code:'ITEM_NOT_FOUND'}]}:priceSelection(catalog,selection,x.stock(cart.storeId));
 if(p.ok)return p;
 const [from,code]=PRICE_ERRORS.find(([k])=>p.errors.some(e=>e.code===k));
 return fail(code,{errors:p.errors.filter(e=>e.code===from).map(e=>({field:at?`${at}.${e.field}`:e.field,code})),maxQuantity:item?.maxQuantity});
}
const same=(a,b)=>a.itemId===b.itemId&&optionsKey(a.options)===optionsKey(b.options);
const lineOf=(cart,lineId)=>cart.lines.find(l=>l.lineId===lineId)||fail('NOT_FOUND');
const maxOf=(x,cart,itemId)=>x.catalog(cart.storeId,cart.catalogVersion).items.find(i=>i.itemId===itemId).maxQuantity;

/** 한 줄 담기. 같은 줄이 있으면 수량만 더한다. 담긴 줄을 돌려준다 */
function put(x,cart,line){
 const old=cart.lines.find(l=>same(l,line));
 if(!old){const l={lineId:x.id('lin'),...line};cart.lines.push(l);return l}
 const maxQuantity=maxOf(x,cart,line.itemId);if(old.quantity+line.quantity>maxQuantity)fail('QUANTITY_LIMIT',{maxQuantity});
 old.quantity+=line.quantity;return old;
}
/** 명령 하나를 하고 마지막으로 바뀐 줄을 돌려준다 */
function step(x,cart,c,at){
 const p=k=>at?`${at}.${k}`:k;
 if(c.op==='ADD'){let last;c.lines.forEach((s,i)=>{const r=priced(x,cart,s,p(`lines[${i}]`));last=put(x,cart,{itemId:s.itemId,options:r.options,quantity:s.quantity,unitPriceWon:r.unitPriceWon})});return last}
 if(c.op==='CLEAR'){cart.lines=[];return null}
 if(c.op==='SET_FULFILLMENT'){cart.fulfillment=c.fulfillment;return null}
 const l=lineOf(cart,c.lineId);
 if(c.op==='REMOVE'||c.op==='SET_QUANTITY'&&!c.quantity){cart.lines=cart.lines.filter(x=>x!==l);return null}
 if(c.op==='SET_QUANTITY'){if(c.quantity>l.quantity)priced(x,cart,{...l,quantity:c.quantity},at);l.quantity=c.quantity;return l}
 const n=c.applyQuantity??l.quantity;if(n>l.quantity)fail('INVALID_REQUEST',{errors:[{field:p('applyQuantity'),code:'INVALID_REQUEST',message:'담은 수량보다 많아요'}]});
 const r=priced(x,cart,{itemId:l.itemId,options:c.options,quantity:n},at),next={itemId:l.itemId,options:r.options,quantity:n,unitPriceWon:r.unitPriceWon};
 if(n<l.quantity){if(same(l,next))return l;l.quantity-=n;return put(x,cart,next)}
 const twin=cart.lines.find(o=>o!==l&&same(o,next));
 if(!twin){Object.assign(l,next);return l}
 cart.lines=cart.lines.filter(o=>o!==l);return put(x,cart,next);
}

const byId=(lines,id)=>lines.find(l=>l.lineId===id),snap=l=>l?JSON.stringify([l.itemId,optionsKey(l.options),l.quantity]):null;
/** 되돌리기. ADD 는 그때 늘린 수량만 빼고, 나머지는 바꾸기 전으로. 그 사이 같은 줄이 바뀌었으면 하지 않는다 */
function undo(x,cart,actionId){
 const a=x.db.actions[actionId];if(!a||a.cartId!==cart.cartId||a.undone)fail('UNDO_CONFLICT');
 const ids=[...new Set([...a.before.lines,...a.after.lines].map(l=>l.lineId))].filter(id=>snap(byId(a.before.lines,id))!==snap(byId(a.after.lines,id)));
 if(a.op==='ADD')for(const id of ids){
  const l=byId(cart.lines,id),then=byId(a.after.lines,id),added=then.quantity-(byId(a.before.lines,id)?.quantity||0);
  if(!l||!same(l,then)||l.quantity<added)fail('UNDO_CONFLICT');
  l.quantity-=added;if(!l.quantity)cart.lines=cart.lines.filter(o=>o!==l)}
 else{
  for(const id of ids)if(snap(byId(cart.lines,id))!==snap(byId(a.after.lines,id)))fail('UNDO_CONFLICT');
  for(const id of ids){
   const was=byId(a.before.lines,id),now=byId(cart.lines,id);
   if(!was)cart.lines=cart.lines.filter(o=>o!==now);
   else if(now)Object.assign(now,clone(was));
   else if(cart.lines.some(o=>same(o,was)))fail('UNDO_CONFLICT');
   else cart.lines.splice(Math.min(a.before.lines.indexOf(was),cart.lines.length),0,clone(was))}
  if(a.before.fulfillment!==a.after.fulfillment){if(cart.fulfillment!==a.after.fulfillment)fail('UNDO_CONFLICT');cart.fulfillment=a.before.fulfillment}
 }
 a.undone=true;
}

/** 이 장바구니를 지금 고쳐도 되는지 */
export function editable(x,cart){
 x.mine(cart,{owner:cart?.ownerId,deviceId:x.db.sessions[cart?.kioskSessionId||cart?.sessionId]?.deviceId});
 if(x.who.owner&&cart.lockedBy)fail('CART_LOCKED');
 const s=x.db.sessions[x.who.owner?cart.sessionId:cart.kioskSessionId||cart.sessionId];
 if(s?.status!=='ACTIVE'||cart.status!=='OPEN')fail('SESSION_EXPIRED');
 touch(x,s);return s;
}

export const cartHandlers={
 startSession(x,{body}){
  const {storeId,channel}=body,w=x.who,kiosk=w.kind==='DEVICE';x.store(storeId);checkVersion(x);
  if((channel==='KIOSK')!==kiosk||kiosk&&w.storeId!==storeId)fail('FORBIDDEN');
  if(!accepting(x,storeId,w.device).open)fail('STORE_CLOSED');
  if(kiosk){const old=kioskSession(x,w.id);if(old)endSessionNow(x,old,'ENDED','RESTART')}
  const s={sessionId:x.id('ses'),storeId,channel,deviceId:kiosk?w.id:null,ownerId:w.owner||null,atStore:body.atStore??true,catalogVersion:x.store(storeId).catalogVersion,layoutVersion:x.store(storeId).layouts[0].layoutVersion,status:'ACTIVE',createdAt:x.now,lastActiveAt:x.now};
  const cart=newCart(x,s);cart.fulfillment=body.fulfillment??null;s.cartId=cart.cartId;x.db.sessions[s.sessionId]=s;
  return [201,sessionView(x,s)];
 },
 endSession(x,{params,query}){
  const s=x.db.sessions[params.sessionId];x.mine(s,{owner:s?.ownerId,deviceId:s?.deviceId});
  if(s.status==='ACTIVE')endSessionNow(x,s,'ENDED',query.reason);return [204];
 },
 getCart(x,{params}){
  const c=x.db.carts[params.cartId];x.mine(c,{owner:c?.ownerId,deviceId:x.db.sessions[c?.kioskSessionId||c?.sessionId]?.deviceId});
  if(c.status==='CLOSED'&&!c.paid)fail('SESSION_EXPIRED');return [200,cartView(x,c)];
 },
 changeCart(x,{params,body}){
  const cart=x.db.carts[params.cartId];editable(x,cart);
  const order=openOrder(x,cart);if(order&&liveAttempt(x,order))fail('PAYMENT_IN_PROGRESS');
  if(body.expectedRevision!==cart.revision)fail('CART_CHANGED',{currentRevision:cart.revision});
  const state=()=>clone({lines:cart.lines,fulfillment:cart.fulfillment}),before=state(),count=l=>l?byId(before.lines,l.lineId)?.quantity||0:0;let last=null;
  if(body.op==='UNDO')undo(x,cart,body.undoOf);
  else if(body.op==='MANY')body.commands.forEach((c,i)=>{last=step(x,cart,c,`commands[${i}]`)||last});
  else last=step(x,cart,body,'');
  if(last&&!cart.lines.includes(last))last=null;
  if(order)cancelUnpaid(x,order,'customer.changed','CART_CHANGED');
  cart.revision++;
  const added=['ADD','SET_QUANTITY','MANY'].includes(body.op)?Math.max(0,(last?.quantity||0)-count(last)):0;
  cart.lastChange=body.op==='UNDO'?null:{actionId:body.actionId,lineId:last?.lineId??null,addedQuantity:added};
  x.db.actions[body.actionId]={actionId:body.actionId,cartId:cart.cartId,op:body.op,before,after:state()};
  return [200,cartView(x,cart)];
 },
};
