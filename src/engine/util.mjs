/* 아이디, 시각, 해시처럼 여러 곳에서 쓰는 작은 것들 */
const CROCKFORD='0123456789ABCDEFGHJKMNPQRSTVWXYZ',B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const random=n=>crypto.getRandomValues(new Uint8Array(n));

/** 접두어_ULID. 앞 10자는 시각, 뒤 16자는 난수 */
export function newId(prefix,now){let t=now,head='';for(let i=0;i<10;i++){head=CROCKFORD[t%32]+head;t=Math.floor(t/32)}return `${prefix}_${head}${[...random(16)].map(b=>CROCKFORD[b%32]).join('')}`}
/** 128비트 난수 22자 */
export const newCode=()=>[...random(22)].map((b,i)=>B64[i===21?b&48:b&63]).join('');
export const randomInt=n=>crypto.getRandomValues(new Uint32Array(1))[0]%n;
export const digits=n=>[...random(n)].map(b=>b%10).join('');
export {B64};

export const iso=ms=>ms==null?null:new Date(ms).toISOString();
export const clone=v=>v===undefined?v:JSON.parse(JSON.stringify(v));
export const stable=v=>Array.isArray(v)?`[${v.map(stable).join()}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join()}}`:JSON.stringify(v)??'null';
/** 53비트 해시(cyrb53). 같은 요청인지, 토큰이 우리 것인지 가리는 데만 쓴다. 비밀을 지키는 용도가 아니다 */
export function hash53(s,seed=0){let a=0xdeadbeef^seed,b=0x41c6ce57^seed;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,2654435761);b=Math.imul(b^c,1597334677)}
 a=Math.imul(a^(a>>>16),2246822507)^Math.imul(b^(b>>>13),3266489909);b=Math.imul(b^(b>>>16),2246822507)^Math.imul(a^(a>>>13),3266489909);return 4294967296*(2097151&b)+(a>>>0)}

const utf8=new TextEncoder(),text=new TextDecoder();
export const toB64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const fromB64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
export const packJson=v=>toB64(utf8.encode(JSON.stringify(v)));
export const unpackJson=s=>JSON.parse(text.decode(fromB64(s)));
export {utf8};

/* 매장은 모두 한국에 있다. 영업일은 businessDayStart 에 바뀐다 */
const KST=9*3600e3,DAY=864e5;
export const kst=ms=>new Date(ms+KST).toISOString();
/* 한국의 날짜를 1970-01-01 부터 센 날 수로 */
export const dayOf=ms=>Math.floor((ms+KST)/DAY);
export const dayStart=day=>day*DAY-KST;
export const dateOf=day=>new Date(day*DAY).toISOString().slice(0,10);
const startMs=hhmm=>{const [h,m]=hhmm.split(':');return (h*60+ +m)*60e3};
export const businessDate=(ms,dayStart)=>kst(ms-startMs(dayStart)).slice(0,10);
/** 이 영업일이 끝나는 때 */
export const businessDayEnd=(ms,dayStart)=>{const s=startMs(dayStart);return Math.floor((ms+KST-s)/DAY)*DAY+DAY+s-KST};
export const won=n=>n.toLocaleString('ko-KR')+'원';
