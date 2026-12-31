/* 기기 등록과 상태, 직원과 PIN */
import {fail} from './core.mjs';
import {accepting,tellAfter} from './accepting.mjs';
import {digits,iso,fromB64,utf8,hash53} from './util.mjs';
import {MIN_APP_VERSION} from './stores.mjs';
import {checkStaffPin,checkVersion} from './orders.mjs';

const TOKEN_MS=15*60e3,OFFLINE_MS=180e3;
export const phoneHash=phone=>hash53('phone:'+phone).toString(36);
export const deviceView=d=>({deviceId:d.deviceId,storeId:d.storeId,kind:d.kind,label:d.label,place:d.place,terminalId:d.terminalId,appVersion:d.appVersion,lastSeenAt:iso(d.lastSeenAt),problem:d.problem,paused:d.paused});
export const offlineAt=d=>d.lastSeenAt+OFFLINE_MS;
export function setProblem(x,d,problem){if(d.problem===problem)return;d.problem=problem;x.emit(d.storeId,'device.health',d.deviceId,++d.healthRevision,['staff'],{deviceId:d.deviceId,deviceLabel:d.label,online:problem!=='OFFLINE',problem})}

/** ES256: r·s 64바이트를 base64url 로. 저장 묶음 밖에서 먼저 확인한다 */
export async function verifySignature(jwk,message,signature){
 try{const key=await crypto.subtle.importKey('jwk',{kty:jwk.kty,crv:jwk.crv,x:jwk.x,y:jwk.y},{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,fromB64(signature),utf8.encode(message))}catch{return false}
}
const NAMES={KIOSK:'번 키오스크',STAFF_TABLET:'번 직원 태블릿',DISPLAY:'번 번호판'};
/** 한 대만 멈추거나 다시 켠다. 주문하던 손님은 그대로 두고 다음 손님부터 받지 않는다 */
export function pauseDevice(x,d,paused){
 if(d.kind!=='KIOSK')fail('INVALID_REQUEST',{errors:[{field:'paused',code:'INVALID_REQUEST',message:'키오스크만 멈출 수 있어요'}]});
 tellAfter(x,d.storeId,()=>{d.paused=paused});
}
const deviceIn=(x,id)=>{const d=x.db.devices[id];if(!d||d.revokedAt)fail('NOT_FOUND');return x.mine(d)};
const staffView=s=>({staffId:s.staffId,displayName:s.displayName,role:s.role});

export const deviceHandlers={
 createDeviceCode(x,{params,body}){let code;do code=digits(8);while(x.db.codes[code]);const expiresAt=x.now+600e3;x.db.codes[code]={code,storeId:params.storeId,kind:body.kind,label:body.label,place:body.place??null,terminalId:body.terminalId??null,expiresAt};return [201,{code,expiresAt:iso(expiresAt)}]},
 registerDevice(x,{body}){
  const c=x.db.codes[body.code];if(!c||c.expiresAt&&c.expiresAt<=x.now)fail('CODE_REJECTED');
  const jwk=body.publicKeyJwk;if(jwk.kty!=='EC'||jwk.crv!=='P-256'||!jwk.x||!jwk.y)fail('INVALID_REQUEST',{errors:[{field:'publicKeyJwk',code:'INVALID_REQUEST',message:'P-256 공개키가 아니에요'}]});
  const all=Object.values(x.db.devices).filter(d=>d.storeId===c.storeId&&d.kind===c.kind),same=all.find(d=>d.jwk.x===jwk.x&&d.jwk.y===jwk.y&&!d.revokedAt);
  if(same)return [201,deviceView(same)];
  const n=all.length+1,d={deviceId:x.id('dev'),storeId:c.storeId,kind:c.kind,label:c.label??n+NAMES[c.kind],place:c.place??null,paused:false,terminalId:c.demo?'t'+n:c.terminalId,jwk:{kty:'EC',crv:'P-256',x:jwk.x,y:jwk.y},appVersion:body.appVersion,lastSeenAt:x.now,problem:'NONE',health:null,healthRevision:0,nonces:[],revokedAt:null};
  if(!c.demo)delete x.db.codes[c.code];
  x.db.devices[d.deviceId]=d;return [201,deviceView(d)];
 },
 issueDeviceToken(x,{params,body}){
  /* 더미를 처음으로 되돌린 뒤에도 기기가 스스로 다시 등록하도록, 모르는 기기는 끊은 기기로 답한다 */
  const d=x.db.devices[params.deviceId];if(!d||d.revokedAt)fail('DEVICE_REVOKED');
  if(!x.out.signatureOk||Math.abs(Date.parse(body.signedAt)-x.now)>60e3||d.nonces.includes(body.nonce))fail('UNAUTHENTICATED');
  d.nonces=[...d.nonces,body.nonce].slice(-20);return [200,x.sign({sub:d.deviceId,kind:'DEVICE',storeId:d.storeId,role:d.kind},TOKEN_MS)];
 },
 reportHealth(x,{params,body}){
  if(params.deviceId!==x.who.id)fail('FORBIDDEN');checkVersion(x);const d=x.who.device;
  Object.assign(d,{appVersion:body.appVersion,lastSeenAt:x.now,health:{terminal:body.terminal,printer:body.printer,nfc:body.nfc,qr:body.qr,voice:body.voice}});
  setProblem(x,d,body.terminal==='ERROR'?'TERMINAL':body.printer==='ERROR'?'PRINTER':['PAPER_OUT','PAPER_LOW'].includes(body.printer)?body.printer:body.nfc==='ERROR'?'NFC':body.qr==='ERROR'?'QR':'NONE');
  const s=x.store(d.storeId);
  return [200,{serverTime:x.at(),capabilities:x.capabilities(d.storeId),accepting:accepting(x,d.storeId,d),baseLevel:s.settings.baseLevel,catalogVersion:s.catalogVersion,layoutVersion:s.layouts[0].layoutVersion,minAppVersion:MIN_APP_VERSION,updateWindow:'23:00-05:00',voice:{stt:'DEVICE',nlu:'CLOUD',modelVersion:null,modelUrl:null,modelSha256:null}}];
 },
 commandDevice(x,{params,body}){
  const d=deviceIn(x,params.deviceId),orderId=body.orderId??null;
  if(body.type==='REPRINT'){if(!orderId)fail('INVALID_REQUEST',{errors:[{field:'orderId',code:'INVALID_REQUEST',message:'다시 뽑을 주문을 적어 주세요'}]});if(!x.mine(x.db.orders[orderId]).ticket)fail('ORDER_STATE')}
  const commandId=x.id('cmd');x.emit(d.storeId,'device.command',commandId,null,['kiosk:'+d.deviceId],{commandId,type:body.type,orderId});return [202];
 },
 listDevices(x,{params}){return [200,{devices:Object.values(x.db.devices).filter(d=>d.storeId===params.storeId&&!d.revokedAt).map(deviceView)}]},
 updateDevice(x,{params,body}){
  const d=deviceIn(x,params.deviceId),{paused,...names}=body;
  if(!x.who.can(Object.keys(names).length?'OWNER':'MANAGER',d.storeId))fail('FORBIDDEN');
  if('label' in names&&Object.values(x.db.devices).some(o=>o!==d&&o.storeId===d.storeId&&!o.revokedAt&&o.label===names.label))fail('INVALID_REQUEST',{errors:[{field:'label',code:'INVALID_REQUEST',message:'같은 이름의 기기가 있어요'}]});
  if(paused!==undefined)pauseDevice(x,d,paused);Object.assign(d,names);return [200,deviceView(d)];
 },
 revokeDevice(x,{params}){const d=deviceIn(x,params.deviceId);d.revokedAt=x.now;return [204]},
 listStaff(x,{params}){return [200,{staff:Object.values(x.db.staff).filter(s=>s.storeId===params.storeId&&s.active).map(staffView)}]},
 addStaff(x,{params,body}){const staffId=x.id('stf');x.db.staff[staffId]={staffId,storeId:params.storeId,displayName:body.displayName,role:body.role,pin:body.pin,phoneHash:body.phone?phoneHash(body.phone):null,active:true,fails:0,lockedUntil:0};return [201,{staffId}]},
 updateStaff(x,{params,body}){const s=x.mine(x.db.staff[params.staffId]);Object.assign(s,body);return [204]},
 unlockStaff(x,{body}){
  const s=x.db.staff[body.staffId];if(!s?.active||s.storeId!==x.who.storeId)fail('PIN_REJECTED');checkStaffPin(x,s,body.pin);
  return [200,{tokens:x.sign({sub:s.staffId,kind:'STAFF',storeId:s.storeId,role:s.role,deviceId:x.who.id},TOKEN_MS),displayName:s.displayName,role:s.role}];
 },
};
