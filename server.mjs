/* 같은 엔진을 진짜 HTTP 와 WebSocket 으로. 상태는 .data/state.json 에 남는다.
   node server.mjs [--port 8787] [--https]   기계 밖(휴대폰)에서도 붙을 수 있게 모든 주소에서 듣는다 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {WebSocketServer} from 'ws';
import {createEngine,keepTicking} from './src/engine/index.mjs';
import {guide} from './src/engine/stores.mjs';
import {loadContract} from './tools/contract.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url)),DIST=path.join(ROOT,'dist');
const TYPES={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',json:'application/json; charset=utf-8',webp:'image/webp',svg:'image/svg+xml'};
const CORS={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','access-control-allow-headers':'authorization,content-type,idempotency-key,if-match,if-none-match,x-client','access-control-expose-headers':'etag,x-dummy-note','access-control-max-age':'600'};

function fileStore(file){
 let text=fs.existsSync(file)?fs.readFileSync(file,'utf8'):null,rev=0;fs.mkdirSync(path.dirname(file),{recursive:true});
 return {rev:()=>rev,read:()=>text,lock:fn=>fn(),write(t){text=t;fs.writeFileSync(file+'.tmp',t);fs.renameSync(file+'.tmp',file);return ++rev}};
}
const readBody=req=>new Promise((ok,no)=>{const parts=[];let size=0;req.on('data',c=>{size+=c.length;if(size>6e6){no(new Error('너무 큰 본문'));req.destroy()}else parts.push(c)}).on('end',()=>ok(Buffer.concat(parts))).on('error',no)});
function parseBody(raw,type=''){if(!raw.length)return null;const text=raw.toString('utf8');if(type.startsWith('text/'))return text;try{return JSON.parse(text)}catch{return text}}

export function startServer({port=8787,host='0.0.0.0',dataFile=path.join(ROOT,'.data/state.json'),tls=null,quiet=false}={}){
 const scheme=tls?'https':'http',engine=createEngine({contract:loadContract(),store:fileStore(dataFile),crossDevice:true,base:h=>`${scheme}://${h.host}/`,onError:e=>console.error(e)});
 const send=(res,status,headers,body)=>{res.writeHead(status,{...CORS,...headers});res.end(body)};
 async function onRequest(req,res){
  if(req.method==='OPTIONS')return send(res,204,{});
  const {pathname}=new URL(req.url,'http://x');
  if(/^\/(v1|__dummy)\//.test(pathname)||pathname==='/v1/stores'){
   const raw=await readBody(req),r=await engine.handle({method:req.method,path:req.url,headers:req.headers,body:parseBody(raw,req.headers['content-type'])});
   return send(res,r.status,r.headers,r.body==null?undefined:typeof r.body==='string'?r.body:JSON.stringify(r.body))}
  if(!['GET','HEAD'].includes(req.method))return send(res,405,{});
  if(pathname==='/ordernow.json')return send(res,200,{'content-type':TYPES.json},JSON.stringify(guide('http',true),null,2));
  const file=path.join(DIST,path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/,''),pathname.endsWith('/')?'index.html':'');
  if(!file.startsWith(DIST+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return send(res,404,{'content-type':'text/plain; charset=utf-8'},'없는 주소예요');
  send(res,200,{'content-type':TYPES[path.extname(file).slice(1)]||'application/octet-stream'},req.method==='HEAD'?undefined:fs.readFileSync(file));
 }
 const listener=(req,res)=>onRequest(req,res).catch(e=>{console.error(e);if(!res.headersSent)send(res,500,{});else res.end()});
 const server=tls?https.createServer(tls,listener):http.createServer(listener),wss=new WebSocketServer({noServer:true,handleProtocols:()=>'ordernow.v1'});
 server.on('upgrade',async(req,socket,head)=>{
  let ws;const protocols=(req.headers['sec-websocket-protocol']||'').split(',').map(s=>s.trim()),r=await engine.openSocket({path:req.url,protocols},{send:t=>ws?.send(t),close:(code,reason)=>ws?.close(code,reason)});
  if(r.error)return socket.end(`HTTP/1.1 ${r.status} ${r.error}\r\nConnection: close\r\n\r\n`);
  wss.handleUpgrade(req,socket,head,w=>{ws=w;w.on('message',d=>r.receive(d.toString())).on('close',()=>r.close());r.start()});
 });
 const stop=keepTicking(engine);
 return new Promise((ok,no)=>server.once('error',no).listen(port,host,()=>{
  const real=server.address().port;
  if(!quiet){console.log(`이 컴퓨터에서   ${scheme}://localhost:${real}`);for(const a of Object.values(os.networkInterfaces()).flat())if(a.family==='IPv4'&&!a.internal)console.log(`다른 기기에서   ${scheme}://${a.address}:${real}`)}
  ok({port:real,engine,close:()=>new Promise(done=>{stop();for(const c of wss.clients)c.terminate();server.close(done);server.closeAllConnections()})})}));
}

/** 자체 서명 인증서. 브라우저가 경고를 한 번 보인다. 다른 기기에서 카메라처럼 https 가 필요한 기능을 볼 때 쓴다 */
function selfSigned(){
 const dir=path.join(ROOT,'.data'),key=path.join(dir,'key.pem'),cert=path.join(dir,'cert.pem');fs.mkdirSync(dir,{recursive:true});
 if(!fs.existsSync(cert)){const ips=Object.values(os.networkInterfaces()).flat().filter(a=>a.family==='IPv4').map(a=>'IP:'+a.address);execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','365','-subj','/CN=ordernow-dummy','-addext',`subjectAltName=DNS:localhost,${ips.join()}`,'-keyout',key,'-out',cert],{stdio:'ignore'})}
 return {key:fs.readFileSync(key),cert:fs.readFileSync(cert)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const at=process.argv.indexOf('--port');
 await startServer({port:at>0?Number(process.argv[at+1]):8787,tls:process.argv.includes('--https')?selfSigned():null});
}
