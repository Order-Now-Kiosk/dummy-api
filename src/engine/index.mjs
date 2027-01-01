/* 더미 서버의 엔진. 어디서 띄우는지 모른다. 저장소, 시계, 계약은 밖에서 받는다.
   handle({method, path, headers, body}) → {status, headers, body}
   openSocket({path, protocols}, {send, close}) → {protocol, receive, close} 또는 {error} */
import {ApiError,Ctx,emptyDb,upgrade,prune,fail} from './core.mjs';
import {check,coerce} from './schema.mjs';
import {hash53,stable,clone,newCode} from './util.mjs';
import {nextJob} from './jobs.mjs';
import {Socket} from './sockets.mjs';
import {dummyRoute} from './dummy.mjs';
import {verifySignature} from './devices.mjs';
import {withWords,withoutWords} from './help.mjs';
import {handlers} from './handlers.mjs';

/** 가린 카드번호. 앞 여섯 자리와 뒤 네 자리까지만 보이고 그 사이는 가렸다. 붙임표와 빈칸은 세지 않는다 */
const MASKED=/^\d{0,6}[*xX●•]{4,}[\d*xX●•]{0,4}$/;

export function memoryStore(text=null){let rev=0;return {rev:()=>rev,read:()=>text,write:t=>{text=t;return ++rev},lock:fn=>fn()}}

export function createEngine({contract,store=memoryStore(),now=Date.now,base='',crossDevice=false,verify=verifySignature,onError=()=>{}}){
 const {ops,schemas,errors,states,seeds,hints}=contract,env={ops,schemas,errors,states,seeds,hints,crossDevice};
 const routes=ops.map(op=>({op,parts:op.path.split('/')})),sockets=new Set(),watchers=new Set();
 let db,text,rev;

 /* ── 저장된 상태 ── */
 function load(){if(db&&rev===store.rev())return;rev=store.rev();text=store.read();try{db=text&&JSON.parse(text)}catch{db=null}db=db?.v===1?upgrade(db,now()):emptyDb(seeds,now())}
 function save(){const t=JSON.stringify(db);if(t!==text){text=t;rev=store.write(t)}}
 function settle(){const real=now();for(let j;(j=nextJob(db,real))&&j.at<=real;)j.run(new Ctx(env,db,j.at));}
 /** 한 묶음으로 바꾼다. 오류가 나면 없던 일로 한다 */
 const transact=fn=>store.lock(()=>{
  load();try{settle();save()}catch(e){db=null;load();onError(e)}
  try{const r=fn();save();return r}catch(e){if(e.keep)save();else{db=text&&JSON.parse(text);if(!db)load()}throw e}
  finally{pump()}
 });
 function pump(){const x=new Ctx(env,db,now());for(const s of sockets){if(s.exp<=x.now)end(s,4401,'UNAUTHENTICATED');else if(x.db.devices[s.actor.device?.deviceId]?.revokedAt)end(s,4403,'DEVICE_REVOKED');else s.pump(x)}for(const w of watchers)w()}
 const end=(s,code,reason)=>{if(sockets.delete(s))s.close(code,reason)};

 /* ── 요청 ── */
 function find(method,pathname){
  const parts=pathname.split('/');
  for(const r of routes){if(r.op.method!==method||r.parts.length!==parts.length)continue;const params={};if(r.parts.every((p,i)=>p[0]==='{'?(params[p.slice(1,-1)]=decodeURIComponent(parts[i]),true):p===parts[i]))return {op:r.op,params}}
  return null;
 }
 function readInput(op,params,search,headers,body){
  const bad=[],query={};
  for(const p of op.params){const raw=p.in==='path'?params[p.name]:p.in==='query'?search.get(p.name)??undefined:headers[p.name.toLowerCase()];
   if(raw===undefined){if(p.required)bad.push({field:p.name,code:'INVALID_REQUEST',message:'빠졌어요'});continue}
   const v=coerce(p.schema,raw,schemas);bad.push(...check(p.schema,v,schemas,p.name));if(p.in==='path')params[p.name]=v;if(p.in==='query')query[p.name]=v}
  if(op.body){const [type,schema]=Object.entries(op.body.types)[0];
   if(body==null){if(op.body.required)bad.push({field:'',code:'INVALID_REQUEST',message:`본문이 없어요 (${type})`})}else bad.push(...check(schema,body,schemas))}
  /* 요청을 기억하기 전에 거른다. 그래야 전체 번호가 같은 요청의 기억에도 남지 않고, 가려서 같은 키로 다시 보낼 수 있다 */
  if(op.id==='reportPaymentResult'&&typeof body?.maskedPan==='string'&&!MASKED.test(body.maskedPan.replace(/[- ]/g,'')))bad.push({field:'maskedPan',code:'INVALID_REQUEST',message:'가린 카드번호만 받아요'});
  if(bad.length)fail('INVALID_REQUEST',{errors:bad.slice(0,20)});
  return query;
 }
 function authorize(x,op,token,storeId){
  const open=op.roles.includes('PUBLIC');
  if(open){try{x.who=x.actor(token)}catch{x.who=null}return}
  /* 끊긴 기기라고 말하기로 한 요청에서만 그렇게 답한다. 다른 데서는 401 을 받고 토큰을 다시 달라고 하다가 알게 된다 */
  try{x.who=x.actor(token)}catch(e){if(op.errors.includes(e.code))throw e}
  if(!x.who)fail('UNAUTHENTICATED');
  if(!op.roles.some(r=>x.who.can(r,storeId))||storeId&&x.who.storeId&&x.who.storeId!==storeId)fail('FORBIDDEN');
 }
 function takeFault(x,op){const f=x.db.faults.find(f=>f.operationId===op.id);if(!f)return;if(--f.times<=0)x.db.faults.splice(x.db.faults.indexOf(f),1);fail(f.code,{},true)}

 function run(x,op,params,search,headers,body){
  x.client=headers['x-client'];x.base=typeof base==='function'?base(headers):base;
  const token=headers.authorization?.replace(/^Bearer /,''),storeId=op.path.startsWith('/v1/stores/{storeId}')?params.storeId:null;
  authorize(x,op,token,storeId);
  const query=readInput(op,params,search,headers,body);
  if(storeId&&!x.db.stores[storeId])fail(op.errors.includes('NOT_FOUND')?'NOT_FOUND':'FORBIDDEN');
  const key=op.params.some(p=>p.name==='Idempotency-Key')&&headers['idempotency-key'],slot=key&&`${x.who?.id||'-'}|${op.id}|${key}`,mark=key&&hash53(stable([params,query,body??null]));
  const old=slot&&x.db.receipts[slot];
  if(old){if(old.mark!==mark)fail('KEY_REUSED');if(old.code)fail(old.code,old.extra);Object.assign(x.headers,old.headers);return [old.status,withWords(x,old.body)]}
  if(op.id==='changeCart'&&key!==body.actionId)fail('INVALID_REQUEST',{errors:[{field:'Idempotency-Key',code:'INVALID_REQUEST',message:'actionId 와 같은 값이어야 해요'}]});
  takeFault(x,op);
  const remember=r=>{if(slot)db.receipts[slot]={mark,at:x.now,...r}};
  try{const [status,out]=handlers[op.id](x,{params,query,body,headers}),r=[status,clone(out)];remember({status,body:withoutWords(r[1]),headers:x.headers});return r}
  catch(e){if(e instanceof ApiError&&errors[e.code].http<500)e.remember=()=>remember({code:e.code,extra:e.extra});throw e}
 }
 /* 개수를 말하는 문구에는 그 메뉴의 수를 넣는다. 메뉴를 모르면 계약이 정한 가장 큰 수다 */
 const errorBody=(code,{maxQuantity=20,...extra})=>({code,message:errors[code].screen.replace('{maxQuantity}',maxQuantity),requestId:'req_'+newCode().slice(0,10),...extra});
 const respond=(status,headers,body)=>({status,headers:{...(body===undefined?{}:{'content-type':'application/json; charset=utf-8'}),'cache-control':'no-store',...headers},body:body===undefined?null:body});

 async function handle({method,path,headers={},body=null}){
  const url=new URL(path,'http://dummy'),low=Object.fromEntries(Object.entries(headers).map(([k,v])=>[k.toLowerCase(),v]));let x;
  const attempt=fn=>transact(()=>{x=new Ctx(env,db,now());return fn(x)});
  try{
   const own=url.pathname.startsWith('/__dummy/')&&dummyRoute(method,url.pathname);
   if(own){const [status,out]=await attempt(x=>{x.base='';const r=own.run(x,{params:own.params,body});const v=clone(r);if(x.out.reset){db=emptyDb(seeds,now());for(const s of [...sockets])end(s,4401,'UNAUTHENTICATED')}return v});return respond(status,{},out)}
   const hit=find(method,url.pathname);if(!hit||hit.op.responses?.[101]!==undefined||/\/events$/.test(hit.op.path))return respond(404,{},errorBody('NOT_FOUND',{}));
   const {op,params}=hit;let signatureOk=false;
   if(op.id==='issueDeviceToken'&&body?.signature){await store.lock(load);const d=db.devices[params.deviceId];signatureOk=!!d&&await verify(d.jwk,`${params.deviceId}.${body.signedAt}.${body.nonce}`,body.signature)}
   const r=await attempt(x=>{x.out.signatureOk=signatureOk;const r=run(x,op,params,url.searchParams,low,body);if(op.id==='startSession')prune(db,x.now);return r});
   if(r[0]===200&&x.headers.etag&&low['if-none-match']===x.headers.etag)return respond(304,x.headers);
   return respond(r[0],x.headers,r[1]);
  }catch(e){
   if(!(e instanceof ApiError)){onError(e);return respond(500,{},errorBody('INTERNAL',{}))}
   if(e.remember)await transact(e.remember);
   return respond(errors[e.code].http,{},errorBody(e.code,e.extra));
  }
 }

 async function openSocket({path,protocols=[]},io){
  const url=new URL(path,'http://dummy'),hit=find('GET',url.pathname),token=protocols.find(p=>p.startsWith('bearer.'))?.slice(7);
  try{return await transact(()=>{
   if(!hit||!/\/events$/.test(hit.op.path)||!protocols.includes('ordernow.v1'))fail('NOT_FOUND');
   const x=new Ctx(env,db,now()),storeId=hit.params.storeId||url.searchParams.get('storeId');x.store(storeId);authorize(x,hit.op,token,hit.params.storeId);
   const after=url.searchParams.get('after'),s=new Socket(x.who,storeId,after===null?null:Number(after),io);
   /* 답(opened)이 먼저 가고 나서 이벤트가 가게 한다 */
   return {protocol:'ordernow.v1',start(){transact(()=>{sockets.add(s);s.start(new Ctx(env,db,now()))})},
    receive(text){if(text==='ping')return io.send('pong');let m;try{m=JSON.parse(text)}catch{return}if(m.type==='auth')transact(()=>{const c=new Ctx(env,db,now()).readToken(m.accessToken);if(c?.sub===s.actor.id)s.exp=c.exp;else end(s,4401,'UNAUTHENTICATED')})},
    close(){sockets.delete(s)}};
  })}catch(e){if(!(e instanceof ApiError)){onError(e);return {error:'INTERNAL',status:500}}return {error:e.code,status:errors[e.code].http}}
 }

 return {
  handle,openSocket,
  /** 밀린 일을 하고 이벤트를 내보낸다 */
  tick:()=>transact(()=>{}),
  /** 다음에 저절로 일어날 일의 때. 없으면 null */
  nextDue(){load();const at=[nextJob(db,now())?.at,...[...sockets].map(s=>s.exp)].filter(Boolean);return at.length?Math.min(...at):null},
  /** 상태가 바뀔 때마다 부른다 */
  watch(fn){watchers.add(fn);return ()=>watchers.delete(fn)},
 };
}

/** 때가 되면 스스로 tick 하게 한다 */
export function keepTicking(engine,now=Date.now){
 let timer;const plan=()=>{clearTimeout(timer);const at=engine.nextDue();if(at!=null){timer=setTimeout(()=>engine.tick(),Math.min(Math.max(at-now(),20),60e3));timer.unref?.()}};
 const stop=engine.watch(plan);plan();return ()=>{clearTimeout(timer);stop()};
}
