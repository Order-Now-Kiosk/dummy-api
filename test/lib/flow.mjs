/* 브라우저 안에서 도는 시험 앱. 다른 주소의 쪽이 숨긴 iframe 다리로 주문을 끝까지 한다. 글로 바꿔 브라우저에 넣으므로 바깥 것을 쓰지 않는다 */
export async function orderThroughBridge(base){
 const frame=document.createElement('iframe');frame.hidden=true;frame.src=base+'bridge.html';
 const wait=new Map(),events=[],origin=new URL(base).origin;let n=0,wake=()=>{};
 const isReady=new Promise(ok=>addEventListener('message',e=>{
  if(e.source!==frame.contentWindow||e.origin!==origin||e.data?.ordernow!==1)return;const m=e.data;
  if(m.kind==='ready')ok(m);else if(m.kind==='message'){events.push(JSON.parse(m.data));wake()}else wait.get(m.id)?.(m)}));
 document.body.append(frame);const ready=await isReady;
 const post=m=>frame.contentWindow.postMessage({ordernow:1,...m},origin),ask=m=>new Promise(ok=>{wait.set(m.id,ok);post(m)});
 const key=()=>crypto.randomUUID(),ulid=()=>[...crypto.getRandomValues(new Uint8Array(26))].map(b=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b%32]).join('');
 let token;const call=async(method,path,body=null,k=key())=>{const r=await ask({id:'r'+ ++n,kind:'request',method,path,body,headers:{'x-client':'kiosk/1.0.0','idempotency-key':k,...(token?{authorization:'Bearer '+token}:{})}});if(r.status>=400)throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(r.body)}`);return r.body};
 const guide=await (await fetch(base+'ordernow.json')).json(),b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
 const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']),device=await call('POST','/v1/devices',{code:guide.demo.registrationCodes.coffee,publicKeyJwk:await crypto.subtle.exportKey('jwk',keys.publicKey),appVersion:'1.0.0'});
 const signedAt=new Date().toISOString(),nonce=key();token=(await call('POST',`/v1/devices/${device.deviceId}/token`,{signedAt,nonce,signature:b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(`${device.deviceId}.${signedAt}.${nonce}`)))})).accessToken;
 const opened=await ask({id:'s1',kind:'open',path:'/v1/stores/coffee/events',protocols:['ordernow.v1','bearer.'+token]});
 const session=await call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK',fulfillment:'TAKEOUT'}),catalog=await call('GET','/v1/stores/coffee/catalog'),actionId='act_'+ulid();
 const cart=await call('POST',`/v1/carts/${session.cartId}/commands`,{op:'ADD',actionId,expectedRevision:1,source:'TOUCH',lines:[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]},actionId);
 const order=await call('POST','/v1/orders',{sessionId:session.sessionId,cartId:cart.cartId,expectedRevision:cart.revision,expectedTotalWon:cart.totalWon,fulfillment:'TAKEOUT'}),pay=await call('POST',`/v1/orders/${order.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:cart.totalWon});
 for(const result of ['CARD_READ','APPROVED'])await call('POST',`/v1/orders/${order.orderId}/payments/${pay.attemptId}/result`,{result,amountWon:cart.totalWon,terminalId:'t1',...(result==='APPROVED'?{terminalTxId:key(),approvalNo:'30012345'}:{})});
 const accepted=await new Promise((ok,no)=>{const look=()=>{const e=events.find(e=>e.type==='order.accepted'&&e.entityId===order.orderId);if(e)ok(e)};wake=look;look();setTimeout(()=>no(new Error('order.accepted 가 오지 않았어요')),8000)});
 const done=await call('GET','/v1/orders/'+order.orderId),photo=new Image();photo.src=catalog.photos[0].url400;await photo.decode();
 return {version:ready.version,protocol:opened.protocol,first:events[0].type,status:done.status,number:done.ticket.number,event:accepted.data.number,totalWon:done.totalWon,photo:[catalog.photos[0].url400,photo.naturalWidth]};
}
