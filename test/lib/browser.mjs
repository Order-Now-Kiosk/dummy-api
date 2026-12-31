import http from 'node:http';
import {chromium} from 'playwright-core';
import {orderThroughBridge} from './flow.mjs';

/** 설치된 Chrome 이 없으면 null */
export const openChrome=()=>chromium.launch({channel:'chrome',headless:true}).catch(()=>null);
/** 더미와 다른 주소(origin)의 빈 쪽을 띄우고 거기서 fn(arg) 를 돌린다 */
export async function elsewhere(browser,fn,arg){
 const server=http.createServer((_,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>다른 주소</title><body>')).listen(0,'127.0.0.1');await new Promise(ok=>server.once('listening',ok));
 const page=await browser.newPage();try{await page.goto(`http://localhost:${server.address().port}/`);return await page.evaluate(fn,arg)}finally{await page.close();server.close()}
}
/** 거기서 다리로 주문 하나를 끝까지 */
export const runBridgeOrder=(browser,base)=>elsewhere(browser,orderThroughBridge,base);
