/* 도움 요청 */
import {fail} from './core.mjs';

export const helpView=(r,withText=true)=>({helpId:r.helpId,kind:r.kind,deviceId:r.deviceId,deviceLabel:r.deviceLabel,status:r.status,step:r.step,askedText:withText?r.askedText:null,amountWon:r.amountWon,itemCount:r.itemCount,orderId:r.orderId,assigneeName:r.assigneeName,customerLeft:r.customerLeft,createdAt:new Date(r.createdAt).toISOString()});
/** 도움에 관한 답은 손님의 말을 빼고 기억하고, 같은 요청이 다시 오면 도움에 남아 있는 말을 넣어 준다. 끝난 도움이거나 손님이 떠난 기기면 없다 */
export const withoutWords=body=>body?.helpId?{...body,askedText:null}:body;
export function withWords(x,body){const r=x.db.help[body?.helpId];return r&&!(r.customerLeft&&r.deviceId===x.who.id)?{...body,askedText:r.askedText}:body}
/** 키오스크에는 자기 요청만, 손님이 한 말 없이 간다 */
export function helpEvent(x,r){x.emit(r.storeId,'help.changed',r.helpId,r.revision,['staff'],helpView(r));x.emit(r.storeId,'help.changed',r.helpId,r.revision,['kiosk:'+r.deviceId],helpView(r,false))}

export function newHelp(x,device,fields){
 const r={helpId:x.id('hlp'),storeId:device.storeId,deviceId:device.deviceId,deviceLabel:device.label,status:'NEW',revision:1,sessionId:null,step:null,askedText:null,amountWon:null,itemCount:0,orderId:null,assigneeName:null,customerLeft:false,createdAt:x.now,claimedAt:null,...fields};
 x.db.help[r.helpId]=r;helpEvent(x,r);return r;
}
export function finishHelp(x,r,event){
 x.move('helpRequest',r,event,'DONE');r.askedText=null;r.doneAt=x.now;
 for(const e of x.store(r.storeId).events)if(e.entityId===r.helpId)e.data.askedText=null;
 helpEvent(x,r);
}
export function claimHelpAs(x,r,name){x.move('helpRequest',r,'staff.claim','COMING');r.assigneeName=name;r.claimedAt=x.now;helpEvent(x,r)}
const own=(x,id)=>x.mine(x.db.help[id],{deviceId:x.db.help[id]?.deviceId});

export const helpHandlers={
 callStaff(x,{body}){
  const d=x.who.device,open=Object.values(x.db.help).find(r=>r.deviceId===d.deviceId&&r.kind===body.kind&&r.status!=='DONE');
  if(open&&!open.customerLeft)return [200,helpView(open)];
  /* 떠난 손님의 요청이 남아 있으면 새 손님의 요청과 섞이지 않게 닫는다 */
  if(open)finishHelp(x,open,'auto_resolved');
  if(body.sessionId&&x.db.sessions[body.sessionId]?.deviceId!==d.deviceId)fail('NOT_FOUND');
  if(body.orderId)x.mine(x.db.orders[body.orderId],{deviceId:x.db.orders[body.orderId]?.deviceId});
  const {kind,sessionId=null,step,askedText=null,orderId=null,itemCount=0}=body;
  const r=newHelp(x,d,{kind,sessionId,step,askedText,orderId,itemCount}),t=orderId&&x.db.orders[orderId].ticket;
  if(kind==='BRING'&&t)t.counter=`${d.label} 옆`;
  return [201,helpView(r)];
 },
 listHelp(x,{params}){return [200,{helpRequests:Object.values(x.db.help).filter(r=>r.storeId===params.storeId&&r.status!=='DONE').sort((a,b)=>a.createdAt-b.createdAt).map(r=>helpView(r))}]},
 claimHelp(x,{params}){const r=own(x,params.helpId),name=x.staffName(r.storeId);if(r.status!=='NEW'&&r.assigneeName!==name)fail('ALREADY_CLAIMED');if(r.status==='NEW')claimHelpAs(x,r,name);return [200,helpView(r)]},
 completeHelp(x,{params}){const r=own(x,params.helpId);if(r.status!=='DONE')finishHelp(x,r,'staff.complete');return [200,helpView(r)]},
 cancelHelp(x,{params}){const r=own(x,params.helpId);if(!['HELP','BRING'].includes(r.kind))fail('NOT_FOUND');if(r.status!=='DONE')finishHelp(x,r,'customer.cancel');return [200,helpView(r)]},
};
