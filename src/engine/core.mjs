/* 요청 하나를 다루는 동안 쓰는 것. 저장된 상태(db)와 시각, 부른 사람을 한데 묶는다 */
import {newId,iso,businessDate,businessDayEnd,hash53,packJson,unpackJson,newCode} from './util.mjs';
import {nextChange} from './accepting.mjs';
import {CAPABILITIES,CONTROL,HOURS,STORES} from './stores.mjs';

/** 계약의 오류. keep 이면 던지기 전에 바꾼 것(틀린 횟수, 새로 매긴 값)을 저장한다 */
export class ApiError extends Error{constructor(code,extra={},keep=false){super(code);this.code=code;this.extra=extra;this.keep=keep}}
export const fail=(code,extra,keep)=>{throw new ApiError(code,extra,keep)};

const MIN=60e3,DAY=864e5;
/* 손님이 한 말이 그대로 들어가거나, 그 말로 지은 글이 들어가는 칸 */
const WORDS=['heardText','speak','title','text','difference','askedText'];
const blank=v=>{for(const k in v)if(WORDS.includes(k)&&typeof v[k]==='string')v[k]='';else if(typeof v[k]==='object')blank(v[k])};
const RANK={STAFF:1,MANAGER:2,OWNER:3};

export function emptyDb(seeds,now){
 const db={v:1,secret:newCode(),control:{...CONTROL},faults:[],stores:{}};
 for(const t of ['codes','devices','staff','users','guests','challenges','refresh','installations','sessions','carts','actions','connectRefs','handoffCodes','handoffs','orders','attempts','refunds','conflicts','help','questions','cards','registrations','shares','photos','receipts','commands'])db[t]={};
 for(const {storeId,code} of STORES){
  db.stores[storeId]={storeId,seq:0,events:[],stock:{},lastNumber:100,businessDate:null,handoffWays:null,acceptingAt:null,
   settings:{businessDayStart:'05:00',hours:HOURS,closedDates:[],pickupLabel:'2번 창구',flags:{voice:CAPABILITIES.voice,handoff:CAPABILITIES.handoff,camera:CAPABILITIES.camera,newLayout:CAPABILITIES.newLayout},preorderEnabled:CAPABILITIES.preorder,appPaymentEnabled:CAPABILITIES.appPayment,cashEnabled:CAPABILITIES.cash,baseLevel:1,paused:false,revision:1},
   catalogVersion:seeds[storeId].catalogVersion,catalogs:{},layouts:[{layoutVersion:seeds[storeId].layout.layoutVersion,publishedAt:now,publishedByName:'기본 배치',restoredFrom:null,layout:null}],layoutDraft:null,catalogDraft:null};
  /* 더미의 등록 번호는 닫히지 않는다. 몇 대든 같은 번호로 등록한다 */
  db.codes[code]={code,storeId,kind:'KIOSK',label:null,terminalId:null,demo:true,expiresAt:null};
  for(const [name,role] of [['김직원','STAFF'],['박점장','MANAGER'],['최점주','OWNER']]){const staffId=newId('stf',now);db.staff[staffId]={staffId,storeId,displayName:name,role,pin:'000000',active:true,fails:0,lockedUntil:0}}
 }
 return db;
}

/** 예전 판은 24:00 과 빈 요일도 받았다. 지금 계약에서는 다음 날 00:00 과 없는 요일이다 */
const tidy=hours=>Object.fromEntries(Object.entries(hours).filter(([,list])=>list.length).map(([day,list])=>[day,list.map(([from,to])=>[from,to==='24:00'?'00:00':to])]));
/** 예전 판이 저장한 상태에 없는 칸을 채우고, 이제 남기지 않는 손님의 말을 지운다. 쓰던 브라우저를 처음으로 되돌리지 않아도 된다 */
export function upgrade(db,now){
 for(const s of Object.values(db.stores)){s.settings.closedDates??=[];s.settings.hours=tidy(s.settings.hours);if(s.acceptingAt===undefined)s.acceptingAt=nextChange(s.settings,now)}
 for(const r of Object.values(db.receipts))if(r.body?.helpId)r.body.askedText=null;
 for(const d of Object.values(db.devices)){d.place??=null;d.paused??=false}
 return db;
}

export class Ctx{
 constructor(env,db,now){this.env=env;this.db=db;this.now=now;this.headers={};this.out={}}
 id(prefix){return newId(prefix,this.now)}
 at(ms=this.now){return iso(ms)}

 /* ── 매장 ── */
 store(storeId){return this.db.stores[storeId]||fail('NOT_FOUND')}
 catalog(storeId,version){const s=this.store(storeId),v=version??s.catalogVersion;return s.catalogs[v]||(this.env.seeds[storeId].catalogVersion===v?this.env.seeds[storeId]:null)}
 layout(storeId,version){const s=this.store(storeId),l=version==null?s.layouts[0]:s.layouts.find(l=>l.layoutVersion===version);return l&&{...(l.layout||this.env.seeds[storeId].layout),layoutVersion:l.layoutVersion}}
 storeLabel(storeId){const c=this.env.seeds[storeId];return `${c.name} ${c.branch}`}
 stock(storeId){return Object.values(this.store(storeId).stock)}
 dayStart(storeId){return this.store(storeId).settings.businessDayStart}
 businessDate(storeId,ms=this.now){return businessDate(ms,this.dayStart(storeId))}
 businessDayEnd(storeId){return businessDayEnd(this.now,this.dayStart(storeId))}

 /* ── 상태 바꾸기. states.json 에 없는 변화는 하지 않는다 ── */
 move(machine,entity,event,to){
  const m=this.env.states[machine],ok=m.transitions.some(t=>t.event===event&&t.to===to&&[].concat(t.from).includes(entity.status));
  if(!ok)throw new Error(`states.json 에 없는 변화: ${machine} ${entity.status} -${event}-> ${to}`);
  entity.status=to;entity.revision=(entity.revision||0)+1;
 }

 /* ── 실시간 이벤트. to: staff, staff:dev_…, display, kiosk, kiosk:dev_…, app, owner:… ── */
 emit(storeId,type,entityId,revision,to,data){const s=this.store(storeId);s.events.push({seq:++s.seq,type,entityId,revision,at:this.at(),to:to.filter(Boolean),data})}

 /** 이 기기에 준 말로 주문의 답에서 손님의 말을 지운다. 글만 비우므로 같은 키로 다시 보내면 나머지는 처음과 같은 답이 간다 */
 forgetWords(deviceId){for(const [slot,{body}] of Object.entries(this.db.receipts))if(body?.utteranceId&&slot.startsWith(deviceId+'|'))blank(body)}

 /* ── 토큰. 저장해 두지 않아도 읽을 수 있게 내용을 담고 우리 것인지만 표시한다 ── */
 sign(claims,ms){const exp=this.now+ms,body=packJson({...claims,exp});return {accessToken:`${packJson({alg:'DUMMY',typ:'JWT'})}.${body}.${hash53(this.db.secret+body).toString(36)}`,expiresAt:iso(exp)}}
 readToken(token){const [,body,mark]=(token||'').split('.');if(!body||hash53(this.db.secret+body).toString(36)!==mark)return null;const c=unpackJson(body);return c.exp>this.now?c:null}

 /** 토큰 → 부른 사람. 끊은 기기는 DEVICE_REVOKED */
 actor(token){
  const c=this.readToken(token);if(!c)return null;const {db}=this;
  if(c.kind==='DEVICE'){const d=db.devices[c.sub];if(!d)return null;if(d.revokedAt)fail('DEVICE_REVOKED');return {id:d.deviceId,kind:'DEVICE',device:d,storeId:d.storeId,exp:c.exp,can:r=>r==='DEVICE_'+(d.kind==='STAFF_TABLET'?'STAFF':d.kind)}}
  if(c.kind==='STAFF'){const s=db.staff[c.sub];if(!s?.active||db.devices[c.deviceId]?.revokedAt)return null;return {id:s.staffId,kind:'STAFF',staff:s,name:s.displayName,storeId:s.storeId,exp:c.exp,can:(r,st)=>RANK[s.role]>=RANK[r]&&(!st||st===s.storeId)}}
  if(c.kind==='GUEST')return db.guests[c.sub]&&!db.guests[c.sub].userId?{id:c.sub,kind:'GUEST',owner:c.sub,exp:c.exp,can:r=>r==='GUEST'}:null;
  const u=db.users[c.sub];if(!u||u.epoch!==c.epoch)return null;
  const mine=(r,st)=>Object.values(db.staff).find(s=>s.userId===u.userId&&s.active&&(!st||s.storeId===st)&&RANK[s.role]>=RANK[r]);
  return {id:u.userId,kind:'MEMBER',owner:u.userId,exp:c.exp,can:(r,st)=>r==='MEMBER'||!!(RANK[r]&&mine(r,st)),nameIn:st=>mine('STAFF',st)?.displayName};
 }
 staffName(storeId){return this.who.name||this.who.nameIn?.(storeId)||null}

 /** 내 것이거나 우리 지점의 것만. 아니면 있는지도 알려 주지 않는다 */
 mine(row,{owner,deviceId}={}){
  const w=this.who;if(!row)fail('NOT_FOUND');
  if(w.kind==='DEVICE'&&w.storeId===row.storeId&&(w.device.kind!=='KIOSK'||deviceId===undefined||deviceId===w.id))return row;
  if(w.owner&&owner===w.owner)return row;
  if(w.kind!=='DEVICE'&&w.can('STAFF',row.storeId))return row;
  return fail('NOT_FOUND');
 }

 capabilities(storeId){
  const s=this.store(storeId),{flags:f,preorderEnabled,appPaymentEnabled,cashEnabled}=s.settings;
  return {voice:f.voice,handoff:f.handoff,handoffWays:!f.handoff?[]:s.handoffWays||this.handoffWays(storeId),camera:f.camera,newLayout:f.newLayout,preorder:preorderEnabled,appPayment:appPaymentEnabled,cash:cashEnabled};
 }
 /* 모든 키오스크에서 되는 방법이 앞, 둘 다 그러면 NFC 가 앞, 아니면 QR 이 앞. 상태를 알린 키오스크가 없으면 모르므로 QR 이 앞이다. 멈춘 것은 세지 않고, 모두 멈췄으면 넘길 곳이 없다 */
 handoffWays(storeId){
  const kiosks=Object.values(this.db.devices).filter(d=>d.storeId===storeId&&d.kind==='KIOSK'&&!d.revokedAt),on=kiosks.filter(d=>!d.paused);if(kiosks.length&&!on.length)return [];
  const all=on.filter(d=>d.health),live=all.filter(d=>this.now-d.lastSeenAt<3*MIN),k=live.length?live:all;
  if(!k.length)return ['QR','NFC'];
  const ready=p=>k.filter(d=>d.health[p]==='READY').length,n={NFC:ready('nfc'),QR:ready('qr')};
  return ['NFC','QR'].filter(w=>n[w]).sort((a,b)=>(n[b]===k.length)-(n[a]===k.length)||(n.NFC===k.length?0:(b==='QR')-(a==='QR')));
 }
}

/** 오래된 것을 지운다. 실시간 이벤트 3일·1,000건, 같은 요청 기억 24시간, 끝난 주문은 최근 200건 */
export function prune(db,now){
 const drop=(t,old)=>{for(const k in db[t])if(old(db[t][k]))delete db[t][k]};
 const newest=(t,n,at)=>{const ks=Object.keys(db[t]);if(ks.length>n)for(const k of ks.sort((a,b)=>at(db[t][a])-at(db[t][b])).slice(0,ks.length-n))delete db[t][k]};
 for(const s of Object.values(db.stores))s.events=s.events.filter(e=>now-Date.parse(e.at)<3*DAY).slice(-1000);
 drop('receipts',r=>now-r.at>DAY);newest('receipts',300,r=>r.at);
 const done=Object.values(db.orders).filter(o=>['PICKED_UP','CANCELLED'].includes(o.status)).sort((a,b)=>b.createdAt-a.createdAt).slice(200);
 for(const o of done)delete db.orders[o.orderId];
 for(const t of ['attempts','refunds','conflicts'])drop(t,x=>!db.orders[x.orderId]);
 drop('help',h=>h.status==='DONE'&&now-h.createdAt>DAY);
 const live=new Set(Object.values(db.orders).filter(o=>!['PICKED_UP','CANCELLED'].includes(o.status)).map(o=>o.cartId));
 drop('sessions',s=>s.status!=='ACTIVE'&&now-s.lastActiveAt>DAY&&!live.has(s.cartId));
 drop('carts',c=>!db.sessions[c.sessionId]&&!live.has(c.cartId));drop('actions',a=>!db.carts[a.cartId]);
 drop('handoffs',h=>!db.carts[h.cartId]&&now-h.createdAt>DAY);drop('questions',q=>!db.sessions[q.sessionId]);
 for(const t of ['connectRefs','handoffCodes','challenges','registrations','shares','refresh','commands'])drop(t,x=>now-(x.expiresAt||0)>DAY);
}
export {clone} from './util.mjs';
