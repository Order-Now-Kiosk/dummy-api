/* dist/ 를 만든다. github.io 에 올라가는 것이 이것이고, Node 서버도 정적 파일은 여기서 준다.
   BASE_URL 은 올라갈 주소다. 읽기 주소의 JSON 에 적는 사진 주소에만 쓴다 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {loadContract,loadOpenapi} from './contract.mjs';
import {createEngine} from '../src/engine/index.mjs';
import {STORES,guide} from '../src/engine/stores.mjs';

const ROOT=fileURLToPath(new URL('..',import.meta.url)),DIST=path.join(ROOT,'dist'),BASE=process.env.BASE_URL||'https://order-now-kiosk.github.io/dummy-api/';
const out=(name,text)=>{const f=path.join(DIST,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,text)};
const site=name=>fs.readFileSync(path.join(ROOT,'src/site',name),'utf8');
fs.rmSync(DIST,{recursive:true,force:true});

const contract=loadContract({slim:true});
const {outputFiles}=await build({entryPoints:[path.join(ROOT,'src/site/bridge.mjs')],bundle:true,minify:true,write:false,format:'iife',target:'chrome87',charset:'utf8',
 plugins:[{name:'contract',setup(b){b.onResolve({filter:/^contract$/},()=>({path:'contract',namespace:'contract'}));b.onLoad({filter:/.*/,namespace:'contract'},()=>({contents:JSON.stringify(contract),loader:'json'}))}}]});
/* 정규식 안의 $ 가 바뀌지 않게 함수로 넣고, 글 안의 </script 가 태그로 읽히지 않게 한다 */
out('bridge.html',site('bridge.html').replace('/*BRIDGE*/',()=>outputFiles[0].text.replace(/<\/script/g,'<\\/script')));
for(const f of ['index.html','site.css','site.js','card.html'])if(fs.existsSync(path.join(ROOT,'src/site',f)))out(f,site(f));
out('ordernow.json',JSON.stringify(guide('browser',false),null,2)+'\n');
out('openapi.json',JSON.stringify(loadOpenapi()));
fs.cpSync(path.join(ROOT,'assets'),path.join(DIST,'assets'),{recursive:true});

/* 상태가 바뀌지 않는 읽기 주소는 파일로도 둔다. 확장자 없는 파일은 github.io 가 application/octet-stream 으로 주므로 .json 짝을 함께 둔다 */
const engine=createEngine({contract:loadContract(),base:BASE}),ask=async(method,path,body,authorization)=>(await engine.handle({method,path,body,headers:{'x-client':'ios/1.0.0','idempotency-key':crypto.randomUUID(),authorization}})).body;
const guest=await ask('POST','/v1/auth/guest',{installationId:'ins_00000000000000000000000000',platform:'IOS'}),bearer='Bearer '+guest.accessToken;
out('v1/stores.json',JSON.stringify(await ask('GET','/v1/stores',null,bearer)));
const seeds=loadContract().seeds;
for(const {storeId} of STORES)for(const what of ['catalog','layout','stock']){
 const text=JSON.stringify(what==='layout'?seeds[storeId].layout:await ask('GET',`/v1/stores/${storeId}/${what}`,null,bearer));
 out(`v1/stores/${storeId}/${what}`,text);out(`v1/stores/${storeId}/${what}.json`,text)}
console.log(`dist/bridge.html ${(fs.statSync(path.join(DIST,'bridge.html')).size/1024).toFixed(0)}KB`);
