/* 실시간 이벤트. 규칙은 contracts/events.json */
import {iso} from './util.mjs';
import {board,refundsToSend} from './orders.mjs';
import {pendingData} from './handoff.mjs';
import {helpView} from './help.mjs';
import {soldOutList} from './menu.mjs';

const REPLAY=1000,COMMAND_MS=120e3;
const envelope=({seq,type,entityId,revision,at,data})=>JSON.stringify({seq,type,entityId,revision,at,data});

function snapshot(x,device){
 const {storeId,kind,deviceId}=device,{db}=x;
 if(kind==='STAFF_TABLET')return {role:'STAFF_TABLET',snapshot:{}};
 if(kind==='DISPLAY')return {role:'DISPLAY',snapshot:board(x,storeId)};
 const h=Object.values(db.handoffs).find(h=>h.deviceId===deviceId&&h.status==='PENDING'),r=Object.values(db.help).find(r=>r.deviceId===deviceId&&r.status!=='DONE');
 return {role:'KIOSK',snapshot:{handoff:h?pendingData(x,h):null,helpRequest:r?helpView(r,false):null,refunds:refundsToSend(x,deviceId),soldOut:soldOutList(x,storeId).map(s=>s.targetKey)}};
}
/** 소켓 하나. send(글), close(번호, 까닭)은 밖에서 준다 */
export class Socket{
 constructor(actor,storeId,after,{send,close}){
  this.storeId=storeId;this.actor=actor;this.after=after;this.exp=actor.exp;this.send=send;this.close=close;this.cursor=null;
  const d=actor.device;this.to=new Set(!d?['app','owner:'+actor.owner]:d.kind==='KIOSK'?['kiosk','kiosk:'+d.deviceId]:d.kind==='DISPLAY'?['display']:['staff','staff:'+d.deviceId]);
 }
 start(x){
  const s=x.store(this.storeId),oldest=s.events[0]?.seq??s.seq+1,{after}=this;
  if(!this.actor.device){this.cursor=s.seq;return}
  if(after==null||after>s.seq||after<oldest-1||s.seq-after>REPLAY){this.send(envelope({seq:s.seq,type:'snapshot',entityId:this.storeId,revision:null,at:iso(x.now),data:snapshot(x,this.actor.device)}));this.cursor=s.seq}
  else{this.cursor=after;this.pump(x)}
 }
 pump(x){
  const s=x.store(this.storeId);if(s.seq<this.cursor)this.cursor=0;
  for(const e of s.events){if(e.seq<=this.cursor)continue;this.cursor=e.seq;
   if(e.to.some(t=>this.to.has(t))&&!(e.type==='device.command'&&x.now-Date.parse(e.at)>COMMAND_MS))this.send(envelope(e))}
 }
}
