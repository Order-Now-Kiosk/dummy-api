/* 기기끼리 상태를 모르는 더미에서만 쓴다(docs/DUMMY.md 5절).
   장바구니를 QR코드 22자(132비트)에 눌러 담고 푼다. 바깥에서는 뜻 없는 번호로 보인다.
   아래 16비트는 검사값, 위 116비트는 내용이고 검사값으로 섞어 둔다.
   만든 때는 9시간마다 처음으로 돌아가는 시계로 적는다. 몇 바퀴째인지는 적지 않고 검사값과 섞는 값을 셈할 때 넣는다. 자리를 쓰지 않으면서, 다른 바퀴에 읽으면 풀리지 않는다.
   줄마다 자주 쓰는 것(추가 선택 없음, 한 개)이 짧아지게 무게를 준다. 그래서 여느 장바구니는 여섯 줄이 들어간다 */
import {visibleGroups,priceSelection,optionsKey} from '../../contracts/price.mjs';
import {B64,hash53} from './util.mjs';

const VERSION=1,CHECK=16n,BODY=116n,UNIT=4000,CLOCK=8192,NEAR=45,MAX_LINES=12;
const PLAIN=16,QTY=[48,24,12,8,5,4,...Array(14).fill(1)],QTY_SUM=QTY.reduce((a,b)=>a+b);
const FULFILLMENT=[null,'DINE_IN','TAKEOUT'];

const subsets=(ids,min,max)=>ids.reduce((all,id)=>[...all,...all.map(s=>[...s,id])],[[]]).filter(s=>s.length>=min&&s.length<=max);
const tables=new WeakMap();
/** 메뉴판에서 담을 수 있는 모든 것. [{itemId, options, w: 무게, at: 앞의 무게 합}] */
export function choices(catalog){
 if(tables.has(catalog))return tables.get(catalog);
 const list=[],index=new Map();let sum=0;
 for(const item of [...catalog.items].sort((a,b)=>a.itemId<b.itemId?-1:1)){
  let picks=[{}];
  for(const id of item.groupIds)picks=picks.flatMap(o=>{const g=visibleGroups(catalog,item.itemId,o).find(g=>g.groupId===id);return g?subsets(g.options.map(x=>x.optionId),g.min,g.max).map(s=>s.length?{...o,[id]:s}:o):[o]});
  for(const o of picks){const p=priceSelection(catalog,{itemId:item.itemId,options:o});if(!p.ok)continue;
   const key=item.itemId+'|'+optionsKey(p.options);if(index.has(key))continue;
   const plain=Object.keys(p.options).every(g=>catalog.groups.find(x=>x.groupId===g).min>0),w=plain?PLAIN:1;
   index.set(key,list.length);list.push({itemId:item.itemId,options:p.options,w,at:sum});sum+=w}
 }
 const t={list,index,sum};tables.set(catalog,t);return t;
}

/* 무게가 다른 기호를 한 수에 쌓고 거꾸로 꺼낸다(ANS) */
const push=(s,w,at,sum)=>s/BigInt(w)*BigInt(sum)+BigInt(at)+s%BigInt(w);
const pop=(s,w,at,sum)=>BigInt(w)*(s/BigInt(sum))+s%BigInt(sum)-BigInt(at);
const flat=(s,v,n)=>push(s,1,v,n);
const mask=(check,key)=>{let m=0n;for(let i=0;i<3;i++)m=m<<50n|BigInt(hash53(`${key}/${check}/${i}`)%2**50);return m&(1n<<BODY)-1n};
const checkOf=(body,key)=>BigInt(hash53(`${key}:${body}`)%2**16),keyOf=(storeId,turn)=>`${storeId}@${turn}`;
const toText=n=>{let s='';for(let i=0;i<22;i++){s=B64[Number(n&63n)]+s;n>>=6n}return s};
const toNumber=s=>[...s].reduce((n,c)=>n<<6n|BigInt(B64.indexOf(c)),0n);

/** 다 들어가지 않으면 null */
export function pack({storeId,catalog,lines,fulfillment,textLevel,hint,now}){
 if(!lines.length||lines.length>MAX_LINES)return null;
 const t=choices(catalog),step=Math.floor(now/UNIT),key=keyOf(storeId,Math.floor(step/CLOCK));let s=0n;
 for(const l of [...lines].reverse()){
  const c=t.list[t.index.get(l.itemId+'|'+optionsKey(l.options))];if(!c)return null;
  const q=l.quantity-1;s=push(s,QTY[q],QTY.slice(0,q).reduce((a,b)=>a+b,0),QTY_SUM);s=push(s,c.w,c.at,t.sum)}
 for(const [v,n] of [[lines.length-1,MAX_LINES],[textLevel||0,4],[FULFILLMENT.indexOf(fulfillment??null),3],[hint,64],[step%CLOCK,CLOCK],[catalog.catalogVersion%16,16],[VERSION,4]])s=flat(s,v,n);
 if(s>>BODY)return null;
 const check=checkOf(s,key);return toText((s^mask(check,key))<<CHECK|check);
}

/** 우리가 만든 것이 아니거나, 메뉴판이 다르거나, 지난 바퀴에 만든 것이면 null. ageMs 는 만든 지 얼마나 됐는지(시계가 다르면 0보다 작을 수 있다) */
export function unpack(code,{storeId,catalog,now}){
 /* 바퀴가 바뀌는 때를 사이에 두고 만들고 읽을 수 있다. 앞뒤 3분이 든 바퀴를 모두 본다 */
 const step=Math.floor(now/UNIT),turns=new Set([step-NEAR,step+NEAR].map(at=>Math.floor(at/CLOCK)));
 for(const turn of turns){const r=read(toNumber(code),keyOf(storeId,turn),catalog);if(r){const {made,...cart}=r;return {...cart,ageMs:(step-turn*CLOCK-made)*UNIT}}}
 return null;
}
function read(n,key,catalog){
 const check=n&0xffffn;let s=n>>CHECK^mask(check,key);
 if(checkOf(s,key)!==check)return null;
 const flatOut=size=>{const v=Number(s%BigInt(size));s/=BigInt(size);return v};
 if(flatOut(4)!==VERSION||flatOut(16)!==catalog.catalogVersion%16)return null;
 const made=flatOut(CLOCK),hint=flatOut(64),fulfillment=FULFILLMENT[flatOut(3)],textLevel=flatOut(4)||null,count=flatOut(MAX_LINES)+1,t=choices(catalog),lines=[];
 for(let i=0;i<count;i++){
  const r=Number(s%BigInt(t.sum));let a=0,b=t.list.length-1;while(a<b){const m=(a+b+1)>>1;if(t.list[m].at<=r)a=m;else b=m-1}
  const c=t.list[a];s=pop(s,c.w,c.at,t.sum);
  const k=Number(s%BigInt(QTY_SUM));let q=0,at=0;while(k>=at+QTY[q])at+=QTY[q++];s=pop(s,QTY[q],at,QTY_SUM);
  lines.push({itemId:c.itemId,options:c.options,quantity:q+1})}
 return s===0n?{made,lines,fulfillment,textLevel,hint}:null;
}
