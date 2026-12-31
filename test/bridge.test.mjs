/* 메시지 다리 (docs/DUMMY.md 3절). 진짜 Chrome 에서 dist/bridge.html 을 띄운다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {startServer} from '../server.mjs';
import {openChrome,runBridgeOrder,elsewhere} from './lib/browser.mjs';

const chrome=await openChrome(),skip=chrome?false:'설치된 Chrome 이 없다';let server,base;
if(chrome){assert.ok(fs.existsSync('dist/bridge.html'),'npm run build 를 먼저 한다');const file=`/tmp/ordernow-test-${process.pid}.json`;server=await startServer({port:0,host:'127.0.0.1',dataFile:file,quiet:true});base=`http://localhost:${server.port}/`;test.after(async()=>{await chrome.close();await server.close();fs.rmSync(file,{force:true})})}

test('다른 주소의 쪽에서 iframe 다리로 주문이 번호까지 간다',{skip},async()=>{
 const r=await runBridgeOrder(chrome,base);
 assert.equal(r.status,'ACCEPTED');assert.equal(r.number,r.event);assert.equal(r.first,'snapshot');assert.equal(r.protocol,'ordernow.v1');assert.ok(r.photo[1]>0);
});

test('iframe: 준비 전에 보낸 요청에도 답하고, hello 에 ready 로 답하고, 소켓을 닫는다',{skip},async()=>{
 const got=await elsewhere(chrome,async base=>{
  const frame=document.createElement('iframe'),got=[];frame.src=base+'bridge.html';addEventListener('message',e=>{if(e.source===frame.contentWindow)got.push({origin:e.origin,...e.data})});
  document.body.append(frame);const post=m=>frame.contentWindow.postMessage({ordernow:1,...m},'*'),until=async test=>{for(let n=0;n<200;n++){const m=got.find(test);if(m)return m;await new Promise(ok=>setTimeout(ok,25))}throw new Error('오지 않았다 '+JSON.stringify(got))};
  /* 껍데기만 뜨고 엔진은 아직인 때를 노린다 */
  const early=setInterval(()=>post({id:'early',kind:'request',method:'GET',path:'/__dummy/control',headers:{},body:null}),1);await until(m=>m.id==='early');clearInterval(early);
  post({kind:'hello'});await until(m=>m.kind==='ready');frame.contentWindow.postMessage({id:'남의 것',kind:'request',method:'GET',path:'/__dummy/state'},'*');
  const h={'x-client':'ios/1.0.0'},guest=await (post({id:'g',kind:'request',method:'POST',path:'/v1/auth/guest',headers:{...h,'idempotency-key':crypto.randomUUID()},body:{installationId:'ins_01KDT4QZ8M0000000000000001',platform:'IOS'}}),until(m=>m.id==='g')),token=guest.body.accessToken;
  post({id:'bad',kind:'open',path:'/v1/me/events?storeId=coffee',protocols:['ordernow.v1','bearer.x']});post({id:'s',kind:'open',path:'/v1/me/events?storeId=coffee',protocols:['ordernow.v1','bearer.'+token]});await until(m=>m.id==='s');
  post({id:'s',kind:'send',data:'ping'});await until(m=>m.id==='s'&&m.data==='pong');post({id:'st',kind:'request',method:'PUT',path:'/__dummy/stock/coffee/item:ame',headers:{},body:{soldOut:true}});await until(m=>m.id==='s'&&m.data!=='pong'&&m.kind==='message');
  post({id:'s',kind:'close',code:1000,reason:'끝'});await until(m=>m.id==='s'&&m.kind==='closed');return got},base);
 const one=(id,kind)=>got.find(m=>m.id===id&&m.kind===kind);assert.ok(got.every(m=>m.ordernow===1&&m.origin===new URL(base).origin));
 assert.equal(got.find(m=>m.kind==='ready').version,'1.0.0');assert.equal(one('early','response').status,200);assert.equal(one('g','response').status,201);assert.equal(one('남의 것','response'),undefined);
 assert.deepEqual([one('bad','closed').code,one('bad','closed').reason],[1006,'UNAUTHENTICATED']);assert.equal(one('s','opened').protocol,'ordernow.v1');assert.equal(JSON.parse(got.find(m=>m.kind==='message'&&m.data!=='pong').data).type,'stock.changed');assert.deepEqual([one('s','closed').code,one('s','closed').reason],[1000,'끝']);
});

/* 안드로이드 WebView: 쪽이 뜨기 전에 OrderNowHost 가 있고, 글로 주고받는다 */
async function webview(ctx,{block=false}={}){
 const page=await ctx.newPage(),got=[];await page.exposeFunction('toApp',json=>{assert.equal(typeof json,'string');got.push(JSON.parse(json))});
 await page.addInitScript(block=>{window.OrderNowHost={postMessage:json=>window.toApp(json)};if(block)Object.defineProperty(window,'localStorage',{get(){throw new Error('막힘')}})},block);await page.goto(base+'bridge.html');
 const until=async test=>{for(let n=0;n<200;n++){const m=got.find(test);if(m)return m;await page.waitForTimeout(25)}assert.fail('오지 않았다 '+JSON.stringify(got))};let n=0;
 return {page,got,until,ask:(method,path,body=null,headers={})=>{const id='r'+ ++n;page.evaluate(m=>window.ordernowBridge.receive(m),JSON.stringify({ordernow:1,id,kind:'request',method,path,headers,body}));return until(m=>m.id===id)}};
}
test('안드로이드: OrderNowHost 와 ordernowBridge 로 글을 주고받고, 다시 켜도 상태가 남는다',{skip},async()=>{
 const ctx=await chrome.newContext(),a=await webview(ctx);await a.until(m=>m.kind==='ready');
 const g=await a.ask('POST','/v1/auth/guest',{installationId:'ins_01KDT4QZ8M0000000000000002',platform:'ANDROID'},{'x-client':'android/1.0.0','idempotency-key':crypto.randomUUID()});assert.equal(g.status,201);
 await a.page.evaluate(()=>window.ordernowBridge.receive('글이 깨졌다'));await a.page.evaluate(()=>window.postMessage({ordernow:1,id:'끼어들기',kind:'request',method:'GET',path:'/__dummy/state'},'*'));
 const me=h=>['GET','/v1/me',null,{'x-client':'android/1.0.0',authorization:'Bearer '+h.body.accessToken}];assert.equal((await a.ask(...me(g))).body.guest,true);assert.ok(!a.got.some(m=>m.id==='끼어들기'));
 await a.page.close();const b=await webview(ctx);assert.equal((await b.ask(...me(g))).status,200);await ctx.close();
});
test('저장소가 막혀 있어도 메모리로 돈다',{skip},async()=>{
 const ctx=await chrome.newContext(),a=await webview(ctx,{block:true});await a.until(m=>m.kind==='ready');assert.equal((await a.ask('PUT','/__dummy/control',{autopilot:false})).status,200);assert.equal((await a.ask('GET','/__dummy/control')).body.autopilot,false);await ctx.close();
});
