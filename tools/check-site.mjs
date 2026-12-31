/* 올라간 더미가 정말 도는지 본다: node tools/check-site.mjs [주소] */
import {openChrome,runBridgeOrder} from '../test/lib/browser.mjs';
const base=process.argv[2]||'https://order-now-kiosk.github.io/dummy-api/';
for(const p of ['','ordernow.json','bridge.html','openapi.json','assets/food/ame.webp','v1/stores.json','v1/stores/coffee/catalog','v1/stores/coffee/catalog.json']){const r=await fetch(base+p);console.log(r.status,r.headers.get('content-type'),r.headers.get('access-control-allow-origin'),'/'+p);if(!r.ok)process.exitCode=1}
const browser=await openChrome();console.log(await runBridgeOrder(browser,base));await browser.close();
