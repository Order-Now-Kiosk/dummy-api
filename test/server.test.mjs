/* Node 로 띄운 더미: 진짜 HTTP 와 WebSocket, 껐다 켜도 남는 상태 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {startServer} from '../server.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ordernow-')),dataFile=path.join(dir,'state.json'),open=()=>startServer({port:0,host:'127.0.0.1',dataFile,quiet:true});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const id=p=>p+'_'+[...crypto.getRandomValues(new Uint8Array(26))].map(b=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b%32]).join('');

function caller(base,client='android'){
 const me={token:null,raw:(method,url,body,headers={})=>fetch(base+url,{method,headers:{'x-client':client+'/1.0.0','idempotency-key':crypto.randomUUID(),...(body?{'content-type':'application/json'}:{}),...(me.token?{authorization:'Bearer '+me.token}:{}),...headers},body:body&&JSON.stringify(body)}),
  async call(...a){const r=await me.raw(...a);const b=r.status===204?null:await r.json();assert.ok(r.ok,JSON.stringify(b));return b},
  socket(url,token=me.token){const ws=new WebSocket(base.replace('http','ws')+url,['ordernow.v1','bearer.'+token]),got=[];let wake=()=>{};ws.on('message',d=>{got.push(d.toString());wake()});
   return {ws,got,until:async(test,ms=4000)=>{const end=Date.now()+ms;for(;;){const hit=got.map(t=>t[0]==='{'?JSON.parse(t):t).find(test);if(hit)return hit;if(Date.now()>end)assert.fail('오지 않았다: '+got.join());await new Promise(ok=>{wake=ok;setTimeout(ok,50)})}}}}};
 return me;
}
async function guest(base){const g=caller(base);g.token=(await g.call('POST','/v1/auth/guest',{installationId:id('ins'),platform:'ANDROID'})).accessToken;return g}
async function kiosk(base){
 const k=caller(base,'kiosk'),keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']),d=await k.call('POST','/v1/devices',{code:'11111111',publicKeyJwk:await crypto.subtle.exportKey('jwk',keys.publicKey),appVersion:'1.0.0'}),signedAt=new Date().toISOString(),nonce=crypto.randomUUID();
 k.id=d.deviceId;k.token=(await k.call('POST',`/v1/devices/${k.id}/token`,{signedAt,nonce,signature:Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,Buffer.from(`${k.id}.${signedAt}.${nonce}`))).toString('base64url')})).accessToken;return k;
}

test('휴대폰과 키오스크가 한 서버로 주문을 끝까지 하고, 껐다 켜도 남는다',async t=>{
 let server=await open();t.after(()=>server.close());let base=`http://127.0.0.1:${server.port}`;
 const about=await (await fetch(base+'/ordernow.json')).json();assert.deepEqual([about.transport,about.crossDevice,about.dummy],['http',true,true]);
 const g=await guest(base),k=await kiosk(base),ks=k.socket('/v1/stores/coffee/events'),gs=g.socket('/v1/me/events?storeId=coffee');assert.equal((await ks.until(e=>e.type==='snapshot')).data.role,'KIOSK');assert.equal(ks.ws.protocol,'ordernow.v1');
 ks.ws.send('ping');await ks.until(e=>e==='pong');
 const own=await k.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'}),s=await g.call('POST','/v1/sessions',{storeId:'coffee',channel:'APP',fulfillment:'TAKEOUT',atStore:true}),actionId=id('act');
 const cart=await g.call('POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId,expectedRevision:1,source:'TOUCH',lines:[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]},{'idempotency-key':actionId});
 /* 태그를 읽은 휴대폰이 주문을 보내면 키오스크에 바로 알림이 간다 */
 const {connectRef}=await k.call('POST',`/v1/devices/${k.id}/connect-refs`),h=await g.call('POST','/v1/handoffs',{cartId:cart.cartId,expectedRevision:cart.revision,deviceId:k.id,connectRef}),asked=await ks.until(e=>e.type==='handoff.pending');assert.equal(asked.data.handoffId,h.handoffId);
 await k.call('POST',`/v1/handoffs/${h.handoffId}/claim`,{sessionId:own.sessionId,connectRef});await gs.until(e=>e.type==='handoff.changed'&&e.data.status==='CLAIMED');
 const o=await k.call('POST','/v1/orders',{sessionId:own.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:4000,fulfillment:'TAKEOUT',handoffId:h.handoffId}),a=await k.call('POST',`/v1/orders/${o.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:4000});
 const url=`/v1/orders/${o.orderId}/payments/${a.attemptId}/result`,paid={result:'APPROVED',amountWon:4000,terminalId:'t1',terminalTxId:'T-1',approvalNo:'30012345'};
 assert.equal((await k.raw('POST',url,{...paid,maskedPan:'1234-5678-9012-3456'})).status,400);await k.call('POST',url,{...paid,maskedPan:'1234-56**-****-7890'});const saved=fs.readFileSync(dataFile,'utf8');assert.ok(saved.includes('1234-56**-****-7890')&&!saved.includes('9012-3456'));
 const one=await ks.until(e=>e.type==='order.accepted'),two=await gs.until(e=>e.type==='order.accepted');assert.equal(one.data.number,two.data.number);
 await server.close();server=await open();base=`http://127.0.0.1:${server.port}`;const again=caller(base);again.token=g.token;assert.equal((await again.call('GET','/v1/orders/'+o.orderId)).ticket.number,one.data.number);
 const later=caller(base,'kiosk');later.token=k.token;const ls=later.socket(`/v1/stores/coffee/events?after=${one.seq-1}`);assert.equal((await ls.until(e=>e.type)).seq,one.seq);ls.ws.close();
});
test('다른 주소의 브라우저 앱이 부를 수 있다. 고장 난 요청에도 계약의 오류로 답한다',async t=>{
 const server=await open(),base=`http://127.0.0.1:${server.port}`,g=await guest(base);t.after(()=>server.close());
 const pre=await fetch(base+'/v1/sessions',{method:'OPTIONS'});assert.equal(pre.status,204);for(const h of ['idempotency-key','x-client','authorization','if-match'])assert.ok(pre.headers.get('access-control-allow-headers').includes(h));
 const r=await g.raw('GET','/v1/stores/coffee/catalog');assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.match(r.headers.get('access-control-expose-headers'),/etag/);
 assert.equal((await g.raw('GET','/v1/stores/coffee/catalog',null,{'if-none-match':r.headers.get('etag')})).status,304);
 const photo=(await r.json()).photos[0].url400;assert.ok(photo.startsWith(base));
 const bad=await fetch(base+'/v1/sessions',{method:'POST',headers:{'x-client':'ios/1.0.0','idempotency-key':crypto.randomUUID(),authorization:'Bearer '+g.token,'content-type':'application/json'},body:'{"storeId":'});assert.equal(bad.status,400);assert.equal((await bad.json()).code,'INVALID_REQUEST');
 const none=await g.raw('GET','/v1/nothing');assert.deepEqual([none.status,(await none.json()).code],[404,'NOT_FOUND']);
 assert.equal((await fetch(base+'/../server.mjs')).status,404);assert.equal((await fetch(base+'/%2e%2e/package.json')).status,404);
});
test('토큰이 없거나 틀리면 소켓을 열지 않는다',async t=>{
 const server=await open(),base=`http://127.0.0.1:${server.port}`,g=await guest(base);t.after(()=>server.close());
 const status=(url,token)=>new Promise(ok=>{const {ws}=g.socket(url,token);ws.on('unexpected-response',(_,r)=>{ok(r.statusCode);ws.terminate()}).on('open',()=>{ok(101);ws.close()}).on('error',()=>{})});
 assert.equal(await status('/v1/stores/coffee/events','wrong.token.here'),401);assert.equal(await status('/v1/stores/coffee/events',g.token),403);assert.equal(await status('/v1/me/events?storeId=coffee',g.token),101);assert.equal(await status('/v1/nothing',g.token),404);
});
