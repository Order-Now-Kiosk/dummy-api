/* 메시지 다리. 규약은 docs/DUMMY.md 3절 */
import {createEngine,keepTicking,memoryStore} from '../engine/index.mjs';
import contract from 'contract';

const DB='ordernow-dummy.db',REV='ordernow-dummy.rev',VERSION='1.0.0';
/** 같은 브라우저의 탭끼리 같은 상태를 본다. 막혀 있거나 가득 차면 메모리만 쓴다 */
function browserStore(){
 try{localStorage.setItem(REV,localStorage.getItem(REV)||'0')}catch{return memoryStore()}
 const spare={text:null,rev:null};
 return {rev:()=>spare.rev??localStorage.getItem(REV),read:()=>spare.text??localStorage.getItem(DB),
  write(text){const rev=crypto.randomUUID();try{localStorage.setItem(DB,text);localStorage.setItem(REV,rev);spare.text=spare.rev=null}catch{Object.assign(spare,{text,rev})}return rev},
  lock:fn=>navigator.locks?navigator.locks.request('ordernow-dummy',fn):fn()};
}
const engine=createEngine({contract,store:browserStore(),base:new URL('.',location.href).href,onError:e=>console.error(e)});
keepTicking(engine);addEventListener('storage',()=>engine.tick());

const sockets=new Map();
async function handle(m,reply){
 if(m?.ordernow!==1)return;const {id,kind}=m,say=x=>reply({ordernow:1,...x});
 if(kind==='hello')return say({kind:'ready',version:VERSION});
 if(kind==='request')return say({id,kind:'response',...await engine.handle(m)});
 if(kind==='open'){
  const closed=(code,reason)=>{sockets.delete(id);say({id,kind:'closed',code,reason})};
  const s=await engine.openSocket(m,{send:data=>say({id,kind:'message',data}),close:closed});
  if(s.error)return closed(1006,s.error);
  sockets.set(id,{...s,closed});say({id,kind:'opened',protocol:s.protocol});return s.start();
 }
 const s=sockets.get(id);if(kind==='send')s?.receive(m.data);
 if(kind==='close'&&s){s.close();s.closed(m.code??1000,m.reason??'')}
}

const host=window.OrderNowHost,framed=window.parent!==window;
const toHost=m=>host.postMessage(JSON.stringify(m)),toParent=origin=>m=>window.parent.postMessage(m,origin==='null'?'*':origin);
const fromHost=json=>{let m;try{m=JSON.parse(json)}catch{return}handle(m,toHost)};
const fromParent=e=>{if(e.source===window.parent)handle(e.data,toParent(e.origin))};
removeEventListener('message',window.keepEarly);
if(host)window.ordernowBridge={receive:fromHost};else if(framed)addEventListener('message',fromParent);else document.getElementById('note').hidden=false;
const ready={ordernow:1,kind:'ready',version:VERSION};
if(host)toHost(ready);else if(framed)toParent('*')(ready);
for(const e of window.early)e.json?host&&fromHost(e.json):framed&&fromParent(e);
