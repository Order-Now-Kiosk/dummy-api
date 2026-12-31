/* 시험용 세상. 시계를 돌릴 수 있는 엔진 하나와 여러 손님·기기. 오는 답마다 계약의 모양인지 본다 */
import assert from 'node:assert/strict';
import {createEngine,memoryStore} from '../../src/engine/index.mjs';
import {check} from '../../src/engine/schema.mjs';
import fs from 'node:fs';
import {newId} from '../../src/engine/util.mjs';
import {loadContract} from '../../tools/contract.mjs';

export const START=Date.parse('2026-12-31T03:00:00.000Z');
const EVENTS=JSON.parse(fs.readFileSync(new URL('../../contracts/events.json',import.meta.url))).realtime;
const ALWAYS=['INVALID_REQUEST','NOT_FOUND','UNAUTHENTICATED','INTERNAL'];

export function world({crossDevice=true,contract=loadContract(),start=START}={}){
 const store=memoryStore(),errors=[];let now=start;
 const engine=createEngine({contract,store,now:()=>now,base:'https://dummy.example/',crossDevice,onError:e=>errors.push(e)}),used=new Set();
 const opOf=(method,path)=>{const parts=path.split('?')[0].split('/');return contract.ops.find(o=>o.method===method&&o.path.split('/').length===parts.length&&o.path.split('/').every((p,i)=>p[0]==='{'||p===parts[i]))};
 const w={
  engine,contract,errors,used,store,
  get now(){return now},
  id:prefix=>newId(prefix,now),
  /** 시계를 돌리고 밀린 일을 하게 한다 */
  async pass(ms){now+=ms;await engine.tick()},
  db:()=>JSON.parse(store.read()),
  edit(fn){const db=JSON.parse(store.read());fn(db);store.write(JSON.stringify(db))},
  dummy:async(method,path,body=null)=>(await engine.handle({method,path:'/__dummy/'+path,body})).body,
  /** 부르는 사람 하나. 토큰과 X-Client 를 들고 있다 */
  as(client,token=null){
   const me={token,async raw(method,path,body=null,{key=crypto.randomUUID(),headers={}}={}){
     const r=await engine.handle({method,path,body,headers:{'x-client':client+'/1.0.0','idempotency-key':key,...(me.token?{authorization:'Bearer '+me.token}:{}),...headers}}),op=opOf(method,path);
     assert.ok(op,`계약에 없는 주소 ${method} ${path}`);assert.deepEqual(errors.splice(0),[],op.id);
     if(r.status<400){used.add(op.id);assert.ok(r.status===304||r.status in op.responses,`${op.id} 가 계약에 없는 ${r.status} 를 냈다`);const s=op.responses[r.status];if(s)assert.deepEqual(check(s,r.body,contract.schemas),[],`${op.id} 의 답\n${JSON.stringify(r.body).slice(0,600)}`);else assert.equal(r.body,null,op.id)}
     else{assert.deepEqual(check({$ref:'#/components/schemas/Error'},r.body,contract.schemas),[],op.id);assert.ok([...op.errors,...ALWAYS].includes(r.body.code),`${op.id} 가 x-errors 에 없는 ${r.body.code} 를 냈다`)}
     return r},
    async call(method,path,body,o){const r=await me.raw(method,path,body,o);assert.ok(r.status<400,`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);return r.body},
    async fails(code,method,path,body,o){const r=await me.raw(method,path,body,o);assert.equal(r.body?.code,code,`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);assert.equal(r.status,contract.errors[code].http);return r.body},
    async listen(path){const events=[],s=await engine.openSocket({path,protocols:['ordernow.v1','bearer.'+me.token]},{send:m=>{if(m==='pong')return events.push(m);const e=JSON.parse(m),known=EVENTS.find(k=>k.type===e.type);assert.ok(known,`events.json 에 없는 ${e.type}`);assert.deepEqual(check(known.data,e.data,contract.schemas),[],e.type);events.push(e)},close:(code,reason)=>events.push({closed:code,reason})});assert.ok(!s.error,s.error);s.start();return Object.assign(events,{socket:s,of:type=>events.filter(e=>e.type===type)})},
    add:(cart,lines,more={})=>{const actionId=w.id('act');return me.call('POST',`/v1/carts/${cart.cartId}/commands`,{op:'ADD',actionId,expectedRevision:cart.revision??cart.cartRevision,source:'TOUCH',lines,...more},{key:actionId})},
    change:(cart,body)=>{const actionId=w.id('act');return me.raw('POST',`/v1/carts/${cart.cartId}/commands`,{actionId,expectedRevision:cart.revision,source:'TOUCH',...body},{key:actionId})}};
   /** 말 한마디. 말뜻은 서버가 규칙으로 읽는다 */
   me.say=(s,text,more={})=>me.call('POST','/v1/voice/resolve',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:s.cartRevision,utteranceId:w.id('utt'),screen:'MENU',catalogVersion:s.catalogVersion,focus:null,pending:null,lastChange:null,text,ops:null,stt:null,nlu:null,...more});
   return me},
  /** 등록하고 토큰까지 받은 기기. code 가 없으면 매장의 데모 번호 */
  async device(storeId='coffee',code={coffee:'11111111',burger:'22222222',korean:'33333333'}[storeId],client='kiosk'){
   const k=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']),me=w.as(client);
   me.device=await me.call('POST','/v1/devices',{code,publicKeyJwk:await crypto.subtle.exportKey('jwk',k.publicKey),appVersion:'1.0.0'});me.id=me.device.deviceId;
   me.login=async()=>{const signedAt=new Date(now).toISOString(),nonce=crypto.randomUUID(),signature=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},k.privateKey,Buffer.from(`${me.id}.${signedAt}.${nonce}`))).toString('base64url');return me.token=(await me.call('POST',`/v1/devices/${me.id}/token`,{signedAt,nonce,signature})).accessToken};
   await me.login();return me},
  async guest(){const me=w.as('android');Object.assign(me,await me.call('POST','/v1/auth/guest',{installationId:w.id('ins'),platform:'ANDROID'}));me.token=me.accessToken;return me},
  /** 문자 인증을 마친 회원. 매장 세 곳의 점주는 01000000000 */
  async member(phone='01012345678',me=w.as('android')){const {challengeId}=await me.call('POST','/v1/auth/phone',{phone}),r=await me.call('POST','/v1/auth/phone/verify',{challengeId,code:'123456'});me.token=r.tokens.accessToken;return Object.assign(me,r.tokens,{me:r.me})},
  owner:()=>w.member('01000000000',w.as('manager')),
  /** 직원 태블릿이나 번호판을 하나 더 등록한다 */
  async extra(kind,storeId='coffee',label='직원 태블릿'){const {code}=await (await w.owner()).call('POST',`/v1/stores/${storeId}/device-codes`,{kind,label});return w.device(storeId,code,kind==='DISPLAY'?'display':'manager')},
  /** 태블릿에서 PIN 으로 들어온 직원 */
  async staff(name='김직원',tablet=null,storeId='coffee'){tablet??=await w.extra('STAFF_TABLET',storeId);const {staff}=await tablet.call('GET',`/v1/stores/${storeId}/staff`),me=w.as('manager'),r=await tablet.call('POST','/v1/staff/unlock',{staffId:staff.find(s=>s.displayName===name).staffId,pin:'000000'});me.token=r.tokens.accessToken;return me},
 };
 return w;
}
/** 한 잔 담고 주문까지 */
export async function orderOne(me,{storeId='coffee',channel='KIOSK',lines=[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]}={}){
 const session=await me.call('POST','/v1/sessions',{storeId,channel,fulfillment:'TAKEOUT',...(channel==='APP'?{atStore:true}:{})}),cart=await me.add(session,lines);
 const order=await me.call('POST','/v1/orders',{sessionId:session.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:cart.totalWon,fulfillment:'TAKEOUT'});return {session,cart,order};
}
export const startCard=(me,order,o)=>me.call('POST',`/v1/orders/${order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:order.totalWon},o);
export const report=(me,order,a,result,more={})=>me.raw('POST',`/v1/orders/${order.orderId}/payments/${a.attemptId}/result`,{result,amountWon:order.totalWon,terminalId:a.terminalId||'t1',...(result==='APPROVED'?{terminalTxId:'TX-'+a.attemptId,approvalNo:'30012345'}:{}),...more});
export async function payOne(me,o){const made=await orderOne(me,o),attempt=await startCard(me,made.order);await report(me,made.order,attempt,'CARD_READ');await report(me,made.order,attempt,'APPROVED');return {...made,attempt}}
