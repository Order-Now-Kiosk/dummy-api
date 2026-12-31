import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {startServer} from '../server.mjs';
import {openChrome,runBridgeOrder} from './lib/browser.mjs';

const chrome=await openChrome(),skip=chrome?false:'설치된 Chrome 이 없다';
test('다른 주소의 쪽에서 iframe 다리로 주문이 번호까지 간다',{skip},async t=>{
 assert.ok(fs.existsSync('dist/bridge.html'),'npm run build 를 먼저 한다');
 const server=await startServer({port:0,host:'127.0.0.1',dataFile:`/tmp/ordernow-test-${process.pid}.json`,quiet:true});t.after(async()=>{await chrome.close();await server.close()});
 const r=await runBridgeOrder(chrome,`http://localhost:${server.port}/`);
 assert.equal(r.status,'ACCEPTED');assert.equal(r.number,r.event);assert.equal(r.first,'snapshot');assert.equal(r.protocol,'ordernow.v1');assert.ok(r.photo[1]>0);
});
