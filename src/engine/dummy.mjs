/* 더미에만 있는 주소 /__dummy/*. 규약은 docs/DUMMY.md 4절 */
import {fail} from './core.mjs';
import {check} from './schema.mjs';
import {accepting,cleanTimes,tellAfter} from './accepting.mjs';
import {CONTROL,HOURS,STORES} from './stores.mjs';
import {deviceView,pauseDevice} from './devices.mjs';
import {accept,ready,pickedUp,orderView} from './orders.mjs';
import {claimedElsewhere} from './handoff.mjs';
import {setStockNow,checkTarget} from './menu.mjs';

const bad=(field,message)=>fail('INVALID_REQUEST',{errors:[{field,code:'INVALID_REQUEST',message}]});
const FLAGS=['voice','handoff','camera','newLayout'],SWITCH={preorder:'preorderEnabled',appPayment:'appPaymentEnabled',cash:'cashEnabled'};
const storeState=(x,storeId)=>{const s=x.store(storeId),now=accepting(x,storeId);return {storeId,label:x.storeLabel(storeId),open:now.open,accepting:now,hours:s.settings.hours,closedDates:s.settings.closedDates,capabilities:x.capabilities(storeId),soldOut:x.stock(storeId).filter(t=>t.soldOut).map(t=>t.targetKey),events:s.seq}};

const ROUTES={
 'GET /__dummy/state':x=>[200,{now:x.at(),control:x.db.control,stores:STORES.map(s=>storeState(x,s.storeId)),
  devices:Object.values(x.db.devices).filter(d=>!d.revokedAt).map(d=>({deviceId:d.deviceId,storeId:d.storeId,kind:d.kind,label:d.label,problem:d.problem,paused:d.paused})),
  orders:Object.values(x.db.orders).sort((a,b)=>b.createdAt-a.createdAt).slice(0,20).map(o=>({orderId:o.orderId,storeId:o.storeId,status:o.status,number:o.ticket?.number??null,totalWon:o.totalWon,createdAt:x.at(o.createdAt)})),
  help:Object.values(x.db.help).filter(h=>h.status!=='DONE').map(h=>({helpId:h.helpId,storeId:h.storeId,kind:h.kind,status:h.status})),faults:x.db.faults}],
 'GET /__dummy/control':x=>[200,x.db.control],
 'PUT /__dummy/control':(x,{body})=>{for(const [k,v] of Object.entries(body||{})){if(!(k in CONTROL)||typeof v!==typeof CONTROL[k]||v<0)bad(k,'없는 칸이거나 모양이 달라요');x.db.control[k]=v}return [200,x.db.control]},
 'POST /__dummy/orders/:orderId/advance':(x,{params})=>{const o=x.db.orders[params.orderId],next={ACCEPTANCE_PENDING:accept,ACCEPTED:ready,READY:pickedUp}[o?.status];if(!o)fail('NOT_FOUND');if(!next)fail('ORDER_STATE');next(x,o);return [200,orderView(x,o)]},
 'PUT /__dummy/stock/:storeId/:targetKey':(x,{params,body})=>{if(typeof body?.soldOut!=='boolean')bad('soldOut','true 나 false');x.store(params.storeId);checkTarget(x,params.storeId,params.targetKey);return [200,setStockNow(x,params.storeId,params.targetKey,body.soldOut)]},
 'PUT /__dummy/stores/:storeId':(x,{params,body})=>{
  const s=x.store(params.storeId),{open,hours,closedDates,capabilities:caps={},...rest}=body||{},shape=x.env.schemas.StoreSettings.properties;
  for(const k in rest)bad(k,'없는 칸이에요');if(open!==undefined&&typeof open!=='boolean')bad('open','true 나 false');
  /* hours 가 null 이면 처음처럼 늘 연다 */
  const next={hours:hours===null?HOURS:hours??s.settings.hours,closedDates:closedDates??s.settings.closedDates};
  for(const k in next){const errors=check(shape[k],next[k],x.env.schemas,k);if(errors.length)fail('INVALID_REQUEST',{errors})}
  for(const [k,v] of Object.entries(caps)){if(k==='handoffWays'?!(v===null||Array.isArray(v)):!(FLAGS.includes(k)||k in SWITCH)||typeof v!=='boolean')bad('capabilities.'+k,'없는 칸이거나 모양이 달라요')}
  const times=cleanTimes(x,next);tellAfter(x,params.storeId,()=>Object.assign(s.settings,times,open!==undefined&&{paused:!open}));
  const before=JSON.stringify(x.capabilities(params.storeId));s.settings.revision++;
  for(const [k,v] of Object.entries(caps))if(k==='handoffWays')s.handoffWays=v;else if(k in SWITCH)s.settings[SWITCH[k]]=v;else s.settings.flags[k]=v;
  const now=x.capabilities(params.storeId);if(before!==JSON.stringify(now))x.emit(params.storeId,'flags.changed','flags',null,['kiosk','staff'],Object.fromEntries(FLAGS.map(k=>[k,now[k]])));
  return [200,storeState(x,params.storeId)]},
 'PUT /__dummy/devices/:deviceId':(x,{params,body})=>{const d=x.db.devices[params.deviceId],{paused,...rest}=body||{};if(!d||d.revokedAt)fail('NOT_FOUND');for(const k in rest)bad(k,'없는 칸이에요');if(typeof paused!=='boolean')bad('paused','true 나 false');pauseDevice(x,d,paused);return [200,deviceView(d)]},
 'POST /__dummy/handoffs/claimed':(x,{body})=>[200,claimedElsewhere(x,body?.code)],
 'POST /__dummy/fail':(x,{body})=>{const {operationId,code,times=1}=body||{};if(!x.env.ops.some(o=>o.id===operationId))bad('operationId','없는 요청이에요');if(!x.env.errors[code])bad('code','없는 오류예요');x.db.faults.push({operationId,code,times});return [200,{faults:x.db.faults}]},
 /* 사진 파일은 받기만 하고 남기지 않는다 */
 'PUT /__dummy/uploads/:photoId':(x,{params})=>x.db.photos[params.photoId]?[200,{ok:true}]:fail('NOT_FOUND'),
 'POST /__dummy/reset':x=>{x.out.reset=true;return [200,{ok:true}]},
};
const table=Object.entries(ROUTES).map(([k,run])=>{const [method,path]=k.split(' ');return {method,parts:path.split('/'),run}});

export function dummyRoute(method,pathname){
 const parts=pathname.split('/');
 for(const r of table){if(r.method!==method||r.parts.length!==parts.length)continue;const params={};if(r.parts.every((p,i)=>p[0]===':'?(params[p.slice(1)]=decodeURIComponent(parts[i]),true):p===parts[i]))return {run:r.run,params}}
 return null;
}
