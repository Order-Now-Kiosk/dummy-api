/* 첫 페이지. github.io 에서처럼 다리로 붙을 때와 Node 서버로 붙을 때 모두 본다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {startServer} from '../server.mjs';
import {openChrome} from './lib/browser.mjs';

const chrome=await openChrome(),skip=chrome?false:'설치된 Chrome 이 없다';test.after(()=>chrome?.close());
for(const [transport,width] of [['browser',360],['http',1200]])test(`${transport}, 폭 ${width}: 주문해 보기, 한 단계 넘기기, 눌러서 불러 보기`,{skip},async t=>{
 const file=`/tmp/ordernow-site-${process.pid}-${width}.json`,server=await startServer({port:0,host:'127.0.0.1',dataFile:file,quiet:true}),page=await chrome.newPage({viewport:{width,height:800}}),wrong=[];t.after(async()=>{await page.close();await server.close();fs.rmSync(file,{force:true})});
 page.on('pageerror',e=>wrong.push(String(e))).on('console',m=>m.type()==='error'&&wrong.push(m.text()));if(transport==='browser')await page.route('**/ordernow.json',r=>r.fulfill({contentType:'application/json',body:fs.readFileSync('dist/ordernow.json','utf8')}));
 await page.goto(`http://localhost:${server.port}/`);await page.waitForSelector('.op');assert.equal(await page.locator('.op').count(),97);
 await page.click('#order');await page.waitForFunction(()=>!document.querySelector('#order').disabled);assert.match(await page.locator('#story li').last().innerText(),/번호는 101번/);
 await page.locator('#store button',{hasText:'다음으로'}).click();await page.locator('#store .row',{hasText:'101번 · 나왔어요'}).waitFor();
 await page.click('#startSession summary');await page.click('#startSession .btn.act');await page.locator('#startSession .code',{hasText:'201'}).waitFor();
 for(let n=0;n<2;n++){await page.evaluate(()=>document.querySelector('#changeCart .code')?.remove());await page.evaluate(()=>{document.querySelector('#changeCart').open=true});await page.click('#changeCart .btn.act');await page.locator('#changeCart .code',{hasText:'200'}).waitFor()}
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,'옆으로 넘치지 않는다');assert.deepEqual(wrong,[]);
});
