/* 첫 페이지. 앱과 똑같이 안내 파일을 읽고 다리나 HTTP 로 부른다 */
const $=s=>document.querySelector(s),base=new URL('.',location.href).href;
function el(tag,props={},...kids){const e=document.createElement(tag);for(const [k,v] of Object.entries(props))k in e?e[k]=v:e.setAttribute(k,v);e.append(...kids.filter(k=>k!=null));return e}
const tidy=text=>text.split(/(?<=[.?!])\s+/).flatMap((t,i)=>[i?' ':'',el('span',{className:'s'},t)]);
const random=n=>[...crypto.getRandomValues(new Uint8Array(n))],newId=p=>`${p}_`+random(26).map(b=>'0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b%32]).join(''),newKey=()=>random(16).map(b=>b.toString(16).padStart(2,'0')).join('');
const saved=(k,v)=>{try{return v===undefined?JSON.parse(localStorage.getItem('ordernow-page.'+k)):localStorage.setItem('ordernow-page.'+k,JSON.stringify(v))}catch{return null}};

/* ── 붙기 ── */
const guide=await (await fetch('ordernow.json')).json(),here=guide.transport==='browser';
async function openBridge(){
 const frame=el('iframe',{hidden:true,src:guide.bridge,title:'다리'}),wait=new Map();let n=0;
 const ready=new Promise(ok=>addEventListener('message',e=>{const m=e.data;if(e.source!==frame.contentWindow||e.origin!==location.origin||m?.ordernow!==1)return;if(m.kind==='ready')ok();else{wait.get(m.id)?.(m);wait.delete(m.id)}}));
 document.body.append(frame);await ready;
 return (method,path,headers,body)=>new Promise(ok=>{const id='p'+ ++n;wait.set(id,ok);frame.contentWindow.postMessage({ordernow:1,id,kind:'request',method,path,headers,body},location.origin)});
}
async function overHttp(method,path,headers,body){const text=typeof body==='string',r=await fetch(path,{method,headers:{...headers,...(body==null?{}:{'content-type':text?'text/csv':'application/json'})},body:body==null?undefined:text?body:JSON.stringify(body)}),t=await r.text();return {status:r.status,body:t?JSON.parse(t):null}}
const send=here?await openBridge():overHttp,dummy=async(method,path,body=null)=>(await send(method,'/__dummy/'+path,{},body)).body;

/* ── 누가 부르는지. 토큰은 처음 필요할 때 받는다 ── */
const CLIENT={kiosk:'kiosk/1.0.0',app:'android/1.0.0',owner:'manager/1.0.0',tablet:'manager/1.0.0',none:'ios/1.0.0'},NAME={kiosk:'키오스크',app:'손님 휴대폰',owner:'점주',tablet:'직원 태블릿',none:'누구나'},tokens={};let store='coffee';
const ROLE={DEVICE_KIOSK:'kiosk',GUEST:'app',MEMBER:'app',STAFF:'owner',MANAGER:'owner',OWNER:'owner',DEVICE_STAFF:'tablet',DEVICE_DISPLAY:'tablet',PUBLIC:'none'},callers=op=>[...new Set(op['x-roles'].map(r=>ROLE[r]))];
const plain=async(who,method,path,body,token)=>{const r=await send(method,path,{'x-client':CLIENT[who],'idempotency-key':body?.actionId||newKey(),...(token?{authorization:'Bearer '+token}:{})},body);if(r.status>=400)throw new Error(r.body.message);return r.body};
const login=async phone=>{const {challengeId}=await plain('app','POST','/v1/auth/phone',{phone});return (await plain('app','POST','/v1/auth/phone/verify',{challengeId,code:guide.demo.smsCode})).tokens.accessToken};
async function device(who,code){
 if(!crypto.subtle)throw new Error('이 주소에서는 기기 서명을 만들 수 없어요. 이 컴퓨터에서 localhost 로 열어 주세요.');
 const slot=`${who}.${store}`,alg={name:'ECDSA',namedCurve:'P-256'};let jwk=saved(slot);
 if(!jwk){const k=await crypto.subtle.generateKey(alg,true,['sign','verify']);jwk=await crypto.subtle.exportKey('jwk',k.privateKey);saved(slot,jwk)}
 const {deviceId}=await plain(who,'POST','/v1/devices',{code:await code(),publicKeyJwk:{kty:jwk.kty,crv:jwk.crv,x:jwk.x,y:jwk.y},appVersion:'1.0.0'}),signedAt=new Date().toISOString(),nonce=newKey(),key=await crypto.subtle.importKey('jwk',jwk,alg,false,['sign']);
 const mark=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(`${deviceId}.${signedAt}.${nonce}`)),signature=btoa(String.fromCharCode(...new Uint8Array(mark))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
 if(who==='kiosk')kiosks[store]=deviceId;return (await plain(who,'POST',`/v1/devices/${deviceId}/token`,{signedAt,nonce,signature})).accessToken;
}
const GET_TOKEN={none:()=>null,app:()=>login('01012345678'),owner:()=>login(guide.demo.ownerPhone),kiosk:()=>device('kiosk',()=>guide.demo.registrationCodes[store]),
 tablet:()=>device('tablet',async()=>(await plain('owner','POST',`/v1/stores/${store}/device-codes`,{kind:'STAFF_TABLET',label:'직원 태블릿'},await tokenOf('owner'))).code)};
const tokenOf=who=>{const slot=['kiosk','tablet'].includes(who)?`${who}.${store}`:who,t=tokens[slot];if(t?.until>Date.now())return t.value;const value=GET_TOKEN[who]();tokens[slot]={value,until:Date.now()+14*60e3};value?.catch?.(()=>delete tokens[slot]);return value};
async function call(who,method,path,body=null,headers={}){
 const go=async()=>send(method,path,{'x-client':CLIENT[who],'idempotency-key':body?.actionId||newKey(),...(who==='none'?{}:{authorization:'Bearer '+await tokenOf(who)}),...headers},body);
 let r=await go();if(r.status===401&&who!=='none'){for(const k in tokens)delete tokens[k];r=await go()}
 if(r.status<400)learn(r.body);look();return r;
}

/* ── 앞에서 받은 값으로 다음 요청을 채운다 ── */
const known={},kiosks={},ITEM={coffee:'ame',burger:'bul',korean:'jeon'};
/* 앞에서 받은 것이 아니라 늘 정해져 있는 것 */
const fixed=(key,path)=>({storeId:store,targetKey:'item:'+ITEM[store],itemId:/\/items\//.test(path)?ITEM[store]:undefined,deviceId:/\/devices\//.test(path)?kiosks[store]:undefined,pin:guide.demo.staffPin,code:/verify$/.test(path)?guide.demo.smsCode:undefined,installationId:'ins_'+'0'.repeat(26)})[key];
function learn(v,key){
 if(Array.isArray(v))return [...v].reverse().forEach(x=>learn(x));
 if(!v||typeof v!=='object'){if(/Id$|^(connectRef|code|refreshToken)$/.test(key)&&typeof v==='string'||/^(catalogVersion|layoutVersion|draftRevision)$/.test(key))known[key]=v;return}
 for(const [k,x] of Object.entries(v))learn(x,k);
 if(v.cartId&&v.lines&&'revision' in v)known.cart=v;else if(v.sessionId&&v.cartRevision)known.cart={revision:v.cartRevision,totalWon:0};
 if(v.orderId&&'ticket' in v)known.order=v;
}
function fill(v,path,who,key){
 if(Array.isArray(v))return v.map(x=>fill(x,path,who));
 if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,fill(x,path,who,k)]));
 const always=fixed(key,path);if(always)return always;if(key==='channel')return who==='kiosk'?'KIOSK':'APP';if(key==='actionId')return newId('act');if(key==='utteranceId')return newId('utt');
 const onOrder=/\/orders\//.test(path),was=onOrder?known.order:known.cart;
 if(['expectedRevision','revision'].includes(key)&&was)return was.revision;if(['expectedTotalWon','expectedAmountWon','amountWon'].includes(key)&&was?.totalWon)return was.totalWon;
 const same=key?.replace(/^expected(.)/,(_,c)=>c.toLowerCase());return same in known&&typeof known[same]===typeof v?known[same]:v;
}

/* ── 한 잔 주문해 보기 ── */
$('#order').onclick=async()=>{
 const list=$('#story'),button=$('#order');list.replaceChildren();button.disabled=true;
 const step=async(title,method,path,body)=>{const li=el('li',{},el('b',{},title),el('code',{},`${method} ${path}`),el('i',{},'…'));list.append(li);try{const r=await call('kiosk',method,path,body);li.lastChild.textContent=r.status;if(r.status>=400){li.className='no';throw new Error(r.body.message)}return [r.body,li]}catch(e){li.className='no';li.lastChild.textContent='멈춤';li.firstChild.textContent=`${title}: ${e.message}`;throw e}};
 try{
  setStore('coffee');const [s]=await step('주문 시작','POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK',fulfillment:'TAKEOUT'});
  const [c]=await step('아이스 아메리카노 큰 컵 담기','POST',`/v1/carts/${s.cartId}/commands`,{op:'ADD',actionId:newId('act'),expectedRevision:s.cartRevision,source:'TOUCH',lines:[{itemId:'ame',options:{temp:['ice'],size:['l']},quantity:1}]});
  const [o]=await step(`주문하기, ${c.totalWon.toLocaleString()}원`,'POST','/v1/orders',{sessionId:s.sessionId,cartId:s.cartId,expectedRevision:c.revision,expectedTotalWon:c.totalWon,fulfillment:'TAKEOUT'});
  const [p]=await step('카드 넣기 기다리기','POST',`/v1/orders/${o.orderId}/payments`,{method:'TERMINAL_CARD',expectedAmountWon:o.totalWon});
  await step('단말기가 승인을 받았다','POST',`/v1/orders/${o.orderId}/payments/${p.attemptId}/result`,{result:'APPROVED',amountWon:o.totalWon,terminalId:p.terminalId,terminalTxId:newKey(),approvalNo:'30012345'});
  const {control}=await dummy('GET','state');if(control.autopilot)await new Promise(ok=>setTimeout(ok,control.acceptMs+200));
  const [done,li]=await step('번호 받기','GET','/v1/orders/'+o.orderId);li.firstChild.textContent=done.ticket?`번호는 ${done.ticket.number}번`:'직원이 아직 받지 않았습니다. 아래에서 ‘다음으로’를 눌러 주세요';
 }catch{}finally{button.disabled=false}
};

/* ── 지금 상태 ── */
const STATUS={PAYMENT_PENDING:'결제 기다림',ACCEPTANCE_PENDING:'접수 기다림',ACCEPTED:'만드는 중',READY:'나왔어요',PICKED_UP:'건네줌',CANCELLED:'취소됨'},HELP={HELP:'도움 요청',CASH:'현금 받기',BRING:'가져다주기',CARD_LEFT:'카드 두고 감'};
/* 주문을 받는지, 누르면 하는 일 */
const DOOR={null:['문을 열었습니다','문 닫기',{open:false}],STORE_PAUSED:['문을 닫았습니다','문 열기',{open:true}],CLOSED_DATE:['쉬는 날','쉬는 날 지우기',{closedDates:[]}],OUT_OF_HOURS:['영업시간 밖','늘 열기',{hours:null}]};
const TIMES=[['acceptMs','주문 받기','결제한 뒤'],['readyMs','다 만들기','받은 뒤'],['pickupMs','건네주기','나온 뒤'],['claimHelpMs','도움에 답하기','부른 뒤'],['doneHelpMs','도움 끝내기','부른 뒤'],['cashMs','현금 받기','부른 뒤'],['handoffPayMs','넘긴 주문 결제하기','휴대폰에서 넘긴 뒤']],LABEL={coffee:'카페',burger:'버거',korean:'한식'};
let last='',timer;
async function look(){clearTimeout(timer);if(!document.hidden)draw(await dummy('GET','state'));timer=setTimeout(look,2000)}
document.addEventListener('visibilitychange',look);
const row=(title,note,...right)=>el('div',{className:'row'},el('span',{},el('b',{},title),note&&el('small',{},note)),...right);
function draw(s){
 const {now,...rest}=s,text=JSON.stringify([rest,store]);if(text===last||document.activeElement?.closest?.('#auto')&&last)return;last=text;
 $('#stores').replaceChildren(...s.stores.map(x=>el('button',{type:'button','aria-pressed':String(x.storeId===store),onclick:()=>setStore(x.storeId)},LABEL[x.storeId])));
 const at=s.stores.find(x=>x.storeId===store),orders=s.orders.filter(o=>o.storeId===store),help=s.help.filter(h=>h.storeId===store),devices=s.devices.filter(d=>d.storeId===store),act=(label,method,path,body)=>el('button',{className:'btn s',type:'button',onclick:async()=>{await dummy(method,path,body);look()}},label);
 const [why,label,fix]=DOOR[at.accepting.reason];
 $('#store').replaceChildren(el('div',{className:'rows'},
  row(at.label,`${why} · 붙은 기기 ${devices.length}대`,act(label,'PUT','stores/'+store,fix)),
  ...at.soldOut.map(k=>row('품절',k,act('다시 팔기','PUT',`stock/${store}/${k}`,{soldOut:false}))),
  ...help.map(h=>row(HELP[h.kind],h.status==='NEW'?'직원을 기다립니다':'직원이 가고 있습니다')),
  ...orders.slice(0,8).map(o=>row(o.number?`${o.number}번 · ${STATUS[o.status]}`:STATUS[o.status],`${o.totalWon.toLocaleString()}원 · ${new Date(o.createdAt).toLocaleTimeString('ko-KR')}`,['ACCEPTANCE_PENDING','ACCEPTED','READY'].includes(o.status)?act('다음으로','POST',`orders/${o.orderId}/advance`):null)),
  orders.length?null:row('아직 주문이 없습니다','위의 ‘주문해 보기’를 눌러 보세요')));
 const put=async body=>{await dummy('PUT','control',body);document.activeElement?.blur();last='';look()};
 $('#auto').replaceChildren(el('div',{className:'rows'},row('저절로 하기',null,el('label',{},s.control.autopilot?'켜짐':'꺼짐',el('input',{type:'checkbox',checked:s.control.autopilot,onchange:e=>put({autopilot:e.target.checked})}))),
  ...TIMES.map(([k,title,when])=>row(title,when,el('label',{},el('input',{type:'number',min:0,step:'any',value:s.control[k]/1e3,'aria-label':`${title} 초`,onchange:e=>e.target.value!==''&&put({[k]:Math.max(0,Math.round(e.target.value*1e3))})}),'초 뒤')))));
}
function setStore(id){store=id;last='';look()}
$('#reset').onclick=async()=>{if(!confirm('주문과 기기를 모두 지우고 처음으로 되돌릴까요?'))return;await dummy('POST','reset');for(const k in tokens)delete tokens[k];for(const k in known)delete known[k];$('#story').replaceChildren();last='';look()};

/* ── API 목록 ── */
const api=await (await fetch('openapi.json')).json(),ref=v=>v?.$ref?v.$ref.split('/').slice(1).reduce((o,k)=>o[k],api):v;
function form(op,method,path){
 const box=el('div'),ways=callers(op),inputs=[],params=(op.parameters||[]).map(ref).filter(p=>p.in!=='header'||p.name==='If-Match'),content=Object.entries(op.requestBody?.content||{})[0];
 const guess=p=>{const s=ref(p.schema),v=fixed(p.name,path)??(p.name==='businessDate'?new Date(Date.now()+4*3600e3).toISOString().slice(0,10):p.name==='If-Match'?/layout/.test(path)?known.draftRevision??1:1:p.name in known?known[p.name]:p.example??s.example??(p.in!=='query'||p.required?s.enum?.[0]??(s.type==='boolean'?true:''):''));return String(v)};
 const who=el('select',{},...ways.map(w=>el('option',{value:w},NAME[w]))),body=content&&el('textarea',{spellcheck:false}),out=el('div'),sample=()=>{if(body){const v=fill(content[1].example,path,who.value);body.value=typeof v==='string'?v:JSON.stringify(v,null,2)}};
 const refill=()=>{for(const [p,i] of inputs)i.value=guess(p);sample()};who.onchange=sample;
 for(const p of params)inputs.push([p,ref(p.schema).enum&&p.in==='query'?el('select',{},...(p.required?[]:['']),...ref(p.schema).enum.map(v=>el('option',{value:v},v))):el('input',{type:'text',autocomplete:'off'})]);
 const go=el('button',{className:'btn act',type:'button',onclick:async()=>{
  const empty=inputs.find(([p,i])=>p.in==='path'&&!i.value);if(empty)return out.replaceChildren(el('p',{className:'code no'},`${empty[0].name} 칸이 비었어요. 그것을 만드는 요청을 먼저 보내 주세요.`));
  go.disabled=true;const headers={},search=new URLSearchParams();let url=path;
  for(const [p,i] of inputs)if(p.in==='path')url=url.replace(`{${p.name}}`,encodeURIComponent(i.value));else if(i.value!=='')p.in==='header'?headers[p.name.toLowerCase()]=i.value:search.set(p.name,i.value);
  try{
   const data=body?content[0]==='text/csv'?body.value:JSON.parse(body.value):null,r=await call(who.value,method,url+(search.size?'?'+search:''),data,headers);
   /* 한 번 더 누르면 새 요청이 되게 한다. 직접 고친 나머지는 그대로 둔다 */
   if(r.status<400&&data?.actionId)body.value=JSON.stringify({...data,actionId:newId('act'),expectedRevision:known.cart.revision},null,2);
   if(r.body?.currentRevision!=null)for(const [p,i] of inputs)if(p.name==='If-Match')i.value=r.body.currentRevision;
   out.replaceChildren(el('p',{className:'code '+(r.status<400?'ok':'no')},`${r.status} ${r.status<400?'됐습니다':r.body.code}`),r.body==null?'':el('pre',{tabIndex:0},JSON.stringify(r.body,null,2)));
  }catch(e){out.replaceChildren(el('p',{className:'code no'},e instanceof SyntaxError?'본문이 JSON 모양이 아니에요':e.message))}
  go.disabled=false}},'보내기');
 box.append(el('p',{},...tidy(op.description||'')),el('div',{className:'fields'},el('label',{},'부르는 쪽',who),...inputs.map(([p,i])=>el('label',{},p.name+(p.required?'':' (없어도 됨)'),i))));
 if(body)box.append(el('label',{},'본문',body));box.append(el('p',{},go),out);return {box,refill};
}
const opened=new Set(),groups=api.tags.map(t=>({name:t.name,list:[]}));
for(const [path,methods] of Object.entries(api.paths))for(const [m,op] of Object.entries(methods)){
 const method=m.toUpperCase(),socket=/\/events$/.test(path),d=el('details',{className:'op',id:op.operationId},el('summary',{},el('span',{className:'mth '+method},socket?'소켓':method),el('b',{},op.summary),el('code',{},path)));d.words=`${op.summary} ${path} ${op.operationId} ${method}`.toLowerCase();
 let made;d.ontoggle=()=>{if(!d.open)return;if(socket){if(!opened.has(d)){opened.add(d);d.append(el('div',{},el('p',{},...tidy(op.description||'')),el('p',{},'WebSocket 이라 여기서는 눌러 볼 수 없습니다.')))}return}if(!made){made=form(op,method,path);d.append(made.box)}made.refill()};
 groups.find(g=>g.name===op.tags[0]).list.push(d)}
$('#ops').append(...groups.map(g=>el('div',{className:'grp'},el('h3',{},g.name),...g.list)));$('#count').textContent=`모두 ${groups.reduce((n,g)=>n+g.list.length,0)}개입니다.`;
$('#find').oninput=e=>{const q=e.target.value.trim().toLowerCase();for(const g of document.querySelectorAll('.grp')){let any=false;for(const d of g.querySelectorAll('.op'))any=!(d.hidden=!d.words.includes(q))||any;g.hidden=!any}};
if(location.hash)document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();

/* ── 주소와 파일 ── */
$('#base').textContent=base.replace(/\/$/,'');$('#kind').textContent=here?'서버의 상태가 이 브라우저 안에 있습니다. 다른 기기에서 한 일은 여기에 보이지 않습니다.':'컴퓨터에 띄운 서버입니다. 이 주소를 쓰는 기기는 모두 같은 상태를 봅니다.';for(const p of document.querySelectorAll('section>p'))if(!p.children.length&&p.textContent)p.replaceChildren(...tidy(p.textContent.trim()));$('#where').textContent=here?'이 브라우저에서 한 일만 보입니다.':'이 서버에 붙은 모든 기기의 일이 보입니다.';
$('#copy').onclick=async()=>{const t=$('#base');try{await navigator.clipboard.writeText(t.textContent);$('#copy').textContent='복사했습니다';setTimeout(()=>$('#copy').textContent='복사',2000)}catch{getSelection().selectAllChildren(t)}};
$('#files').append(...['ordernow.json','openapi.json','v1/stores.json',...Object.keys(LABEL).flatMap(s=>['catalog','layout'].map(f=>`v1/stores/${s}/${f}.json`))].map(f=>el('li',{},el('a',{href:f},f))));
look();
