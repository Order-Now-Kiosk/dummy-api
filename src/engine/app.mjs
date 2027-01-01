/* 휴대폰 앱: 비회원, 문자 인증, 내 주문, 자주 시킨 메뉴, 매장 찾기, 카드, 가족에게 보내기 */
import {priceSelection,optionsKey} from '../../contracts/price.mjs';
import {fail} from './core.mjs';
import {accepting} from './accepting.mjs';
import {iso,newCode,digits} from './util.mjs';
import {STORES,DEMO} from './stores.mjs';
import {labels} from './cart.mjs';
import {orderView,liveAttempt} from './orders.mjs';
import {phoneHash} from './devices.mjs';

const DAY=864e5,TOKEN_MS=15*60e3,REUSE_MS=60e3,CARD_MS=3000;
const staffOf=(x,u)=>Object.values(x.db.staff).filter(s=>s.userId===u.userId&&s.active);

function login(x,kind,id,family=newCode()){
 const days=kind==='MEMBER'&&staffOf(x,x.db.users[id]).length?30:90,refreshToken=newCode()+newCode();
 x.db.refresh[refreshToken]={kind,id,family,used:false,expiresAt:x.now+days*DAY};
 return {...x.sign({sub:id,kind,...(kind==='MEMBER'?{epoch:x.db.users[id].epoch}:{})},TOKEN_MS),refreshToken};
}
const person=x=>x.who.kind==='MEMBER'?x.db.users[x.who.id]:x.db.guests[x.who.id];
function meView(x,p){return {userId:p.userId&&!p.guestId?p.userId:null,guest:!!p.guestId,screenLevel:p.screenLevel,memberships:p.guestId?[]:staffOf(x,p).map(s=>({storeId:s.storeId,storeLabel:x.storeLabel(s.storeId),staffId:s.staffId,role:s.role}))}}
const OWNED=['sessions','carts','handoffs','handoffCodes','orders','installations'];

const card=c=>({paymentMethodId:c.paymentMethodId,cardName:c.cardName,last4:c.last4,isDefault:c.isDefault});
const cardsOf=(x,userId)=>Object.values(x.db.cards).filter(c=>c.userId===userId);
/** 결제사 화면에서 등록을 마쳤다. 두 번째 카드는 늘 거절되는 카드다 */
export function finishRegistration(x,r){
 const mine=cardsOf(x,r.userId),declines=mine.length===1,paymentMethodId=x.id('pmt');
 x.db.cards[paymentMethodId]={paymentMethodId,userId:r.userId,cardName:declines?'거절되는 카드':'체험카드',last4:declines?'0002':digits(4),isDefault:!mine.length,declines};
 Object.assign(r,{status:'SUCCEEDED',paymentMethodId});
}
export const registrationDue=r=>r.createdAt+CARD_MS;

/** 고른 조합의 지금 값과 판매 여부 */
function usual(x,storeId,{itemId,options,quantity},{count,lastOrderedAt,lastPriceWon}){
 const now=x.catalog(storeId),item=now.items.find(i=>i.itemId===itemId&&i.active),p=item&&priceSelection(now,{itemId,options}),ok=p?.ok&&priceSelection(now,{itemId,options},x.stock(storeId)).ok;
 const l=labels(item?now:x.env.seeds[storeId],itemId,options);
 return {selection:{itemId,options,quantity},easyName:l.easyName,easyOptionLabels:l.easyOptionLabels,count,lastOrderedAt:iso(lastOrderedAt),lastPriceWon:lastPriceWon??p.unitPriceWon,currentPriceWon:ok?p.unitPriceWon:null,availability:!p?.ok?'REMOVED':!ok?'SOLD_OUT':lastPriceWon!=null&&p.unitPriceWon!==lastPriceWon?'PRICE_CHANGED':'OK'};
}
const metres=(a,b)=>{const r=Math.PI/180,x=(b.lng-a.lng)*r*Math.cos((a.lat+b.lat)*r/2),y=(b.lat-a.lat)*r;return Math.round(Math.hypot(x,y)*6371e3)};

export const appHandlers={
 startGuest(x,{body}){
  const old=Object.values(x.db.guests).find(g=>g.installationId===body.installationId&&!g.userId),g=old||{guestId:x.id('gst'),installationId:body.installationId,screenLevel:null,userId:null};
  x.db.guests[g.guestId]=g;return [201,login(x,'GUEST',g.guestId)];
 },
 startPhoneLogin(x,{body}){const challengeId=x.id('chl'),expiresAt=x.now+180e3;x.db.challenges[challengeId]={challengeId,phone:phoneHash(body.phone),tries:0,expiresAt};return [202,{challengeId,expiresAt:iso(expiresAt)}]},
 finishPhoneLogin(x,{body}){
  const c=x.db.challenges[body.challengeId];if(!c||c.expiresAt<=x.now||c.tries>=5)fail('CODE_REJECTED');
  if(body.code!==DEMO.smsCode){c.tries++;fail('CODE_REJECTED',{},true)}
  delete x.db.challenges[c.challengeId];
  let u=Object.values(x.db.users).find(u=>u.phone===c.phone);
  if(!u){const userId=x.id('usr');u=x.db.users[userId]={userId,phone:c.phone,screenLevel:null,epoch:1}}
  for(const s of Object.values(x.db.staff))if(s.phoneHash===u.phone||s.role==='OWNER'&&u.phone===phoneHash(DEMO.ownerPhone))s.userId=u.userId;
  if(x.who?.kind==='GUEST'){const g=person(x);u.screenLevel??=g.screenLevel;g.userId=u.userId;for(const t of OWNED)for(const r of Object.values(x.db[t]))if(r.ownerId===g.guestId)r.ownerId=u.userId}
  return [200,{tokens:login(x,'MEMBER',u.userId),me:meView(x,u)}];
 },
 refreshTokens(x,{body}){
  const r=x.db.refresh[body.refreshToken];if(!r||r.expiresAt<=x.now)fail('UNAUTHENTICATED');
  /* 답이 오다가 끊겼을 수 있다. 쓴 지 60초 안이고 그때 준 것을 아직 쓰지 않았으면 한 번 더 준다 */
  const again=r.used&&x.now-(r.usedAt??0)<=REUSE_MS&&x.db.refresh[r.next]?.used===false;
  if(r.used&&!again){for(const [k,o] of Object.entries(x.db.refresh))if(o.family===r.family)delete x.db.refresh[k];if(r.kind==='MEMBER'&&x.db.users[r.id])x.db.users[r.id].epoch++;fail('UNAUTHENTICATED',{},true)}
  const alive=r.kind==='MEMBER'?x.db.users[r.id]:x.db.guests[r.id]&&!x.db.guests[r.id].userId;if(!alive)fail('UNAUTHENTICATED');
  if(again)delete x.db.refresh[r.next];else Object.assign(r,{used:true,usedAt:x.now});
  const tokens=login(x,r.kind,r.id,r.family);r.next=tokens.refreshToken;return [200,tokens];
 },
 getMe(x){return [200,meView(x,person(x))]},
 updateMe(x,{body}){const p=person(x);p.screenLevel=body.screenLevel;return [200,meView(x,p)]},
 deleteMe(x){
  const {id}=x.who,{db}=x;if(Object.values(db.orders).some(o=>o.ownerId===id&&(liveAttempt(x,o)||['ACCEPTANCE_PENDING','ACCEPTED','READY'].includes(o.status))))fail('ORDER_STATE');
  for(const t of OWNED)for(const r of Object.values(db[t]))if(r.ownerId===id)r.ownerId=null;
  for(const [k,r] of Object.entries(db.refresh))if(r.id===id)delete db.refresh[k];
  for(const [k,i] of Object.entries(db.installations))if(i.ownerId===null)delete db.installations[k];
  for(const c of cardsOf(x,id))delete db.cards[c.paymentMethodId];for(const s of Object.values(db.staff))if(s.userId===id)s.userId=null;
  delete db.users[id];delete db.guests[id];return [204];
 },
 putInstallation(x,{params,body}){x.db.installations[params.installationId]={installationId:params.installationId,ownerId:x.who.id,...body};return [204]},
 deleteInstallation(x,{params}){if(x.db.installations[params.installationId]?.ownerId===x.who.id)delete x.db.installations[params.installationId];return [204]},
 listMyOrders(x,{query}){
  const {active,cursor,limit=20}=query,going=o=>['ACCEPTANCE_PENDING','ACCEPTED','READY'].includes(o.status)||o.status==='PAYMENT_PENDING'&&!!liveAttempt(x,o);
  const all=Object.values(x.db.orders).filter(o=>o.ownerId===x.who.id&&(active?going(o):going(o)||o.paidAt)).sort((a,b)=>b.createdAt-a.createdAt||(a.orderId<b.orderId?1:-1));
  const from=cursor?all.findIndex(o=>o.orderId===cursor)+1:0,page=all.slice(from,from+limit);
  return [200,{orders:page.map(o=>orderView(x,o)),nextCursor:from+limit<all.length?page.at(-1).orderId:null}];
 },
 listUsuals(x,{params}){
  const {storeId}=params;x.store(storeId);const done=Object.values(x.db.orders).filter(o=>o.ownerId===x.who.id&&o.storeId===storeId&&o.status==='PICKED_UP'&&x.now-o.pickedUpAt<90*DAY).sort((a,b)=>b.createdAt-a.createdAt),groups=new Map();
  for(const o of done)for(const l of o.lines){const k=l.itemId+'|'+optionsKey(l.options),g=groups.get(k);if(g)g.count++;else groups.set(k,{line:l,count:1,lastOrderedAt:o.createdAt,lastPriceWon:l.unitPriceWon})}
  const often=[...groups.values()].filter(g=>g.count>1).sort((a,b)=>b.count-a.count||b.lastOrderedAt-a.lastOrderedAt).slice(0,3),pick=often.length?often:[...groups.values()].slice(0,1);
  return [200,{usuals:pick.map(g=>usual(x,storeId,g.line,g))}];
 },
 findStores(x,{query}){
  const {lat,lng,radius=2000,q}=query,here=lat!=null&&lng!=null;
  let list=STORES.map(s=>({...s,distanceM:here?metres({lat,lng},s):null}));
  /* 지어낸 매장이라 어디서 부르든 근처에 있는 것으로 친다. 50m 안에는 한 곳만 둔다 */
  if(here&&list.every(s=>s.distanceM>radius))list=list.map((s,i)=>({...s,distanceM:30+i*130}));
  if(q)list=list.filter(s=>x.storeLabel(s.storeId).replace(/\s/g,'').includes(q.replace(/\s/g,'')));else if(here)list=list.filter(s=>s.distanceM<=radius);
  return [200,{stores:list.sort((a,b)=>a.distanceM-b.distanceM).map(s=>{const {open,nextOpenAt}=accepting(x,s.storeId);return {storeId:s.storeId,name:x.env.seeds[s.storeId].name,branch:x.env.seeds[s.storeId].branch,address:s.address,distanceM:s.distanceM,open,nextOpenAt,preorder:x.capabilities(s.storeId).preorder}})}];
 },
 listCards(x){return [200,{paymentMethods:cardsOf(x,x.who.id).map(card)}]},
 startCardRegistration(x){const registrationId=x.id('reg'),expiresAt=x.now+600e3;x.db.registrations[registrationId]={registrationId,userId:x.who.id,status:'PENDING',paymentMethodId:null,createdAt:x.now,expiresAt};return [201,{registrationId,registrationUrl:`${x.base}card.html?r=${registrationId}`,expiresAt:iso(expiresAt)}]},
 getCardRegistration(x,{params}){const r=x.db.registrations[params.registrationId];if(r?.userId!==x.who.id)fail('NOT_FOUND');return [200,{registrationId:r.registrationId,status:r.status,paymentMethodId:r.paymentMethodId}]},
 deleteCard(x,{params}){const c=x.db.cards[params.paymentMethodId];if(c?.userId!==x.who.id)fail('NOT_FOUND');delete x.db.cards[c.paymentMethodId];const [next]=cardsOf(x,x.who.id);if(c.isDefault&&next)next.isDefault=true;return [204]},
 createShare(x,{body}){
  const catalog=x.catalog(body.storeId);body.lines.forEach((l,i)=>{const p=priceSelection(catalog,l);if(!p.ok)fail('INVALID_REQUEST',{errors:p.errors.map(e=>({field:`lines[${i}].${e.field}`,code:'INVALID_REQUEST'}))})});
  const code=[...crypto.getRandomValues(new Uint8Array(8))].map(b=>'23456789ABCDEFGHJKMNPQRSTVWXYZ'[b%30]).join(''),expiresAt=x.now+DAY;
  x.db.shares[code]={code,storeId:body.storeId,lines:body.lines,expiresAt};return [201,{code,url:`https://ordernow.example/s/${code}`,expiresAt:iso(expiresAt)}];
 },
 getShare(x,{params}){const s=x.db.shares[params.code];if(!s||s.expiresAt<=x.now)fail('NOT_FOUND');return [200,{storeId:s.storeId,storeLabel:x.storeLabel(s.storeId),lines:s.lines.map(l=>usual(x,s.storeId,l,{count:0,lastOrderedAt:x.now,lastPriceWon:null}))}]},
};
