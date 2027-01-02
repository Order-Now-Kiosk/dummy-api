/* 말뜻을 읽는 모델의 자리를 대신하는 규칙 해석기. 더미에만 있다. 손님 말 → 할 일 목록(계약의 VoiceOps). 못 알아들으면 빈 목록.
   틀리게 낸 것은 voice.mjs 의 checkOps 가 한 번 더 막는다. 어긋나면 담지 않고 다시 묻는다 */
import {plain,namesIn,numbersIn,optionsIn,menuHints} from '../../contracts/voice.mjs';
import {visibleGroups} from '../../contracts/price.mjs';

const WANT=/줘|주세요|주이소|주시|주실|줄래|줄 수|담아|할게|할께|먹을게|마실게|시킬게|부탁/;
const TALK=/(마실래|먹을래|마실거|먹을거야|먹지$|먹고싶|전화|이쪽으로|배고)/;
const PARTICLE=/^(은|는|이|가|을|를|도|만|나|이나|랑|이랑|하고|에다|에|로|으로|요|이요|예요|이고|빼|말고|의|같|대신|추가|더|있|없|얼마|주|줘|하나|둘|셋|넷|한|두|세|네|다섯|\d)/;
const GENERIC=/^(커피|음료|음료수|버거|햄버거|밥|국수|빵|찌개|메뉴|거|것|걸로|거로|이거|그거|저거|그걸로|이걸로)$/;
/* 묻는 말. 위에서부터 먼저 맞는 것 */
const TOPICS=[
 ['SET',/커져|커지|세트\S*(뭐|무엇|들어|달라|차이)/],
 ['PLACE',/화장실|와이파이|비밀번호|주차|콘센트|충전|흡연|정수기|휴지|물[은이]?어디|몇시|영업|문(열|닫)/],
 ['INGREDIENT',/알레르기|알러지|땅콩|성분|재료가|말고뭐|(?<!커피\S?\S?)(들어있|들어가요|들어가나|들었)/],
 ['PAY_METHOD',/(카드|현금|페이|상품권|포인트|적립|쿠폰|할부)\S{0,4}(돼|되나|되죠|될까|받|가능|있)/],
 ['PICKUP',/(어디서|언제|어떻게)\S{0,2}(받|찾|나와|나오|가져)/],
 ['OTHER',/리필|반찬|포장(돼|되)|셀프|(뭐가|어떻게)(달라|다르)/],
 ['COFFEE',/커피\S{0,2}(안|없|들)|카페인(?:이?없는(?:거|걸|것)(?:로도?|도)?(?:있|되|돼|팔))?/],
 ['SPICY',/매워|매운가|맵나|맵습|맵죠|매콤한가/],
 ['RICE',/밥\S*(나오|나와|주나|같이|포함|따로|별도|딸려)/],
 ['SIZE',/몇(미리|밀리|인분|개예|개인|개들|개나|조각)|양[이은](?!랑)|얼마나(커|크|많)|혼자\S*먹|크기/],
 ['PRICE',/얼마|가격|몇원/],
 ['RECOMMEND',/추천|잘나가|인기|맛있|제일싼|뭐가좋|뭐있|먹으려면/],
 ['AVAILABLE',/있어|있나|있습|있지|없지|없나|없어요?\?|팔아|파나|파시|돼요|되나|될까|가능/]];

/** 글을 띄어쓰기 뺀 글(t)로 바꾸고, t 의 자리로 손님이 한 말을 다시 꺼낼 수 있게 한다 */
function read(raw){
 const chars=[...raw.normalize('NFC')],at=[],words=[];let k=0;
 chars.forEach((c,i)=>{if(plain(c))at.push(i)});
 for(const w of raw.normalize('NFC').split(/\s+/)){const n=plain(w).length;if(n)words.push({w:plain(w),s:[k,k+=n]})}
 return {t:plain(raw),words,said:(a,b)=>chars.slice(at[a],at[b-1]+1).join('')};
}
const touch=(a,b)=>a[0]<b[1]&&b[0]<a[1],inside=(a,b)=>b[0]<=a[0]&&a[1]<=b[1];

/* 한마디를 시킨 일마다 나눈다. “쿠키 하나 주고 / 화장실은 어디예요?” */
function clauses(raw,ctx){
 const out=[];let cur=[];const named=ws=>namesIn(plain(ws.join('')),ctx.seed).length>0,flush=()=>{if(cur.length)out.push(cur.join(' '));cur=[]};
 const all=raw.normalize('NFC').split(/\s+/).filter(Boolean),asks=t=>TOPICS.some(([,r])=>r.test(t))&&!optionsIn(t,ctx.seed.groups).length;
 for(const [i,w] of all.entries()){
  if(w==='그리고'){flush();continue}
  cur.push(w);const p=plain(w),t=plain(cur.join(''));
  if(/(얼마고|어디고|이고요|취소하고)$/.test(p)||/^(포장|먹고).*고$/.test(t)||/[.?!]$/.test(w)&&t.length>2||/(주고|주시고요?|주세요|줘요?|주이소)$/.test(p)&&(named(cur)||ctx.cart.length&&asks(plain(all.slice(i+1).join(''))))
   ||/(은|는|을|를|도)?빼고$/.test(t)&&namesIn(t,ctx.seed).some(n=>n.s[0]===0&&/^(은|는|을|를|도)?빼고$/.test(t.slice(n.s[1]))&&ctx.cart.some(l=>l.itemId===n.itemId)))flush();
 }
 flush();return out;
}

export function interpret(ctx){
 const c={...ctx,cart:ctx.cart||[]},{seed}=c,hints=menuHints(seed,c.hints),ops=[],item=id=>seed.items.find(i=>i.itemId===id),group=id=>seed.groups.find(g=>g.groupId===id);
 const units=hints.units.join('|'),cut=hints.cancel.map(plain).join('|'),dropped=new RegExp(`^(${units})?(은|는|이|가|도|거|걸로|로)?(${cut})`),filler=new Set([...hints.filler,'제발','빨리','얼른']);
 if(TALK.test(plain(c.text))&&!WANT.test(c.text))return [];
 for(const raw of clauses(c.text,c)){const r=clause(raw);if(!r)return [];ops.push(...r)}
 return ops.slice(0,6);

 function clause(raw){
  const {t,words,said}=read(raw),whole=said(0,t.length),lost=s=>dropped.test(t.slice(s[1])),want=WANT.test(raw),pending=c.pending,held=pending?.held?.[0];
  /* 예상 금액을 따져 보는 말이다. */
  if(/(?:하면|시키면|담으면|사면|먹으면).*원(?:이|을|도)?(?:안)?넘/.test(t))return null;
  /* numbersIn은 단어별로 찾는다. "두 잔은 차갑게 한 잔은 따뜻하게"는 말한 순서로 나눈다. */
  const wordOf=s=>words.find(w=>w.s[0]<=s[0]&&s[0]<w.s[1]),nums=numbersIn(t,hints).sort((a,b)=>a.s[0]-b.s[0]);
  const pick=(groups,within=[0,t.length])=>optionsIn(t,groups).filter(o=>inside(o.s,within)&&!lost(o.s)),choice=o=>({groupId:o.groupId,optionIds:[o.optionId],said:said(o.s[0],o.s[1]+(t.slice(o.s[1]).match(/^만?추가/)?.[0].length||0))});
  /* 이름이 낱말의 처음이고 뒤에 다른 말이 붙지 않아야 그 메뉴다. ‘새우튀김’은 새우버거가 아니다 */
  const clean=n=>{const w=wordOf(n.s),after=t.slice(n.s[1],Math.max(n.s[1],words.find(x=>x.s[0]<n.s[1]&&n.s[1]<=x.s[1]).s[1])),before=t.slice(w.s[0],n.s[0]);
   return (!after||PARTICLE.test(after)||pick(seed.groups).some(o=>o.s[0]===n.s[1])||namesIn(t,seed).some(m=>m.s[0]===n.s[1]))&&(!before||pick(seed.groups).some(o=>o.s[1]===n.s[0])||namesIn(t,seed).some(m=>m.s[1]===n.s[0]))};
  /* “와플은 시키지 마세요”, “와플은 싫고 쿠키 주세요”의 앞 메뉴 */
  const forbidden=n=>/^(?:(?:은|는|을|를|도)?(?:시키|주문하|하|담|넣|고르)지(?:는)?(?:마|말)|(?:은|는|이|가|을|를|도)?(?:싫어|싫고|싫으|싫은|안먹|못먹|별로))/.test(t.slice(n.s[1]));
  /* 두 메뉴가 함께 쓰는 이름은 한 번만 센다. 담은 메뉴가 있으면 그것으로 본다. 어느 것인지 묻는 일은 voice.mjs 가 한다 */
  const own=n=>c.cart.some(l=>l.itemId===n.itemId),all=namesIn(t,seed).sort((a,b)=>own(b)-own(a)).filter((n,i,l)=>l.findIndex(m=>m.s[0]===n.s[0]&&m.s[1]===n.s[1])===i);
  const names=all.filter(n=>clean(n)&&!lost(n.s)&&!forbidden(n)).sort((a,b)=>a.s[0]-b.s[0]);
  /* followOps가 고쳐 말한 대상을 못 찾았어도 "그 메뉴라고요"를 새 주문으로 넘기지 않는다. */
  if(all.some(n=>/^이?(?:라고|라구|라니까|라고했어|라고했는데)요?$/.test(t.slice(n.s[1]))))return null;
  if(!names.length&&all.some(forbidden))return null;
  const others=seed.alternatives.flatMap(a=>a.names.map(plain).map(n=>[n,t.indexOf(n)])).filter(([,i])=>i>=0).map(([n,i])=>{const w=wordOf([i,i+n.length]);return {alt:true,s:[i,Math.max(i+n.length,w.s[1]-(/(은|는|이|가|을|를|도|랑|하고|요|로)$/.exec(t.slice(i+n.length,w.s[1]))?.[0].length||0))]}}).filter((a,i,l)=>!l.some((b,j)=>j!==i&&inside(a.s,b.s)&&(b.s[1]-b.s[0]>a.s[1]-a.s[0]||j<i)));
  const things=[...names.filter(n=>!others.some(o=>touch(o.s,n.s))),...others].sort((a,b)=>a.s[0]-b.s[0]);
  /* 메뉴도 수도 선택도 아닌 말. 처음 보는 메뉴 이름일 수 있다 */
  const unknown=()=>{const w=words.find(w=>w.w.length>1&&!filler.has(w.w)&&!names.some(n=>touch(n.s,w.s))&&!nums.some(n=>touch(n.s,w.s))&&!pick(seed.groups).some(o=>touch(o.s,w.s))&&!lost(w.s)&&!dropped.test(w.w.slice(1))&&!/^(얼마|가격|있|없|주|줘|담아|해|할|하|돼|되|좀|이거|그거|저거|이건|그건|모두|전부|다해|합쳐|바꾸|시키|합계|총|지금|여기|제일|몇|뭐|어떤|추천|빼|넣|바꿔|같은|아까|방금|추가)/.test(w.w)&&!GENERIC.test(w.w));
   if(!w)return null;const n=w.w.replace(/(은|는|이|가|을|를|도|랑|이랑|요|이요|로)$/,'');return n.length>1?{name:n,s:[w.s[0],w.s[0]+n.length]}:null};

  /* ── 묻는 말 ── */
  const amount=nums.length&&names.length&&want,mild=!names.length&&!pending&&/(안매운|안맵|매운)(거|건|게|메뉴|음식|버거)/.test(t)&&!c.cart.some(l=>item(l.itemId).groupIds.includes('spicy')),topic=mild?'SPICY':TOPICS.find(([k,r])=>{const m=(t+(/\?/.test(raw)?'?':'')).match(r);return m&&!(amount&&['AVAILABLE','COFFEE'].includes(k))&&!all.some(n=>inside([m.index,m.index+m[0].length],n.s))})?.[0]
   ||(!want&&!pending&&names.length&&(/어때|(?<!하)나요$|까요$|(?<!추)가요$/.test(t)||/\?\s*$/.test(raw))?'OTHER':null);
  const guide=/어디\S{0,3}(내|넣|꽂|대|눌)|(이제|다음)\S*(뭐|어떻게)|뭐\S{0,2}눌러|어떻게해/.test(t);
  if(guide&&!names.length)return [{op:'GUIDE',said:whole}];
  /* “직원 불러 주실 수 있나요?”는 직원이라는 메뉴가 있느냐는 말이 아니다 */
  const crew=!things.length&&/직원|점원|종업원/.test(t);
  if(topic&&!(crew&&topic==='AVAILABLE')){
   const target=names[0]?item(names[0].itemId):null,un=!target&&['PRICE','AVAILABLE'].includes(topic)?others[0]?{name:said(...others[0].s)}:unknown():null;
   const choices=['PRICE','AVAILABLE','SIZE'].includes(topic)?last(pick(target?seed.groups.filter(g=>target.groupIds.includes(g.groupId)):seed.groups).filter(o=>!names.some(n=>inside(o.s,n.s)))):[];
   const q=['PRICE','AVAILABLE'].includes(topic)?nums.find(n=>!choices.some(o=>touch(o.s,n.s))&&!all.some(a=>inside(n.s,a.s))):null;
   const bare=topic==='PRICE'&&!target&&!un&&!choices.length,focus=bare&&/이거|이건|그거|그건/.test(t)&&c.focus?.itemId,filter=topic==='SPICY'&&!target?(/안매|안맵|맵지않|덜매/.test(t)?'NOT_SPICY':'SPICY'):topic==='COFFEE'&&/카페인/.test(t)?'DECAF':topic==='COFFEE'&&!target?'NO_COFFEE':null;
   return [{op:'ASK',topic:bare&&!focus?'TOTAL':topic==='AVAILABLE'&&!target&&!un?'OTHER':topic,itemId:target?.itemId||focus||null,name:un?.name||null,choices:choices.map(choice),quantity:q?.v??null,filter,said:whole}];
  }

  /* ── 직원, 결제, 포장 ── */
  if(!things.length){
   if(crew||/불러|도와|도움|아주머니|사장님|여기요$/.test(t))return [{op:'STAFF',said:whole}];
   if(/결제|계산|카드|현금|상품권|(폰|페이)(으)?로/.test(t))return [{op:'PAY',method:/카드/.test(t)?'CARD':/폰|페이/.test(t)?'PHONE':/현금|상품권/.test(t)?'CASH':'ANY',said:whole}];
  }
  const out=[],place=t.match(/포장|가져갈|싸갈|테이크아웃|먹고갈|여기서먹|매장에서먹/);
  if(place){out.push({op:'FULFILLMENT',fulfillment:/먹/.test(place[0])?'DINE_IN':'TAKEOUT',said:things.length?said(place.index,place.index+place[0].length):whole});if(!things.length)return out}

  /* ── 떠 있는 물음에 답하기 ── */
  if(pending&&held){
   const gs=seed.groups.filter(g=>item(held.itemId).groupIds.includes(g.groupId)),heard=last(pick(gs)),own=things.filter(n=>!heard.some(o=>touch(o.s,n.s))),reply=(accepted,choices=[])=>[...out,{op:'ANSWER',questionId:pending.questionId,accepted,choices:choices.map(choice),said:whole}];
   if(!own.length){
    if(/안할|안먹|됐|싫|괜찮아요$|^아니|그냥\S*갈게|말고/.test(t)&&!heard.length)return reply(false);
    if(pending.kind==='OFFER'){if(/^(네|예|응|어|좋|그래|그걸|그렇)|좋아요|(주세요|할게요|줘요?)$/.test(t))return reply(true,heard)}
    else if(heard.length){const l=pending.steps?.length&&c.cart.find(l=>l.itemId===held.itemId);if(l&&heard.every(o=>l.options[o.groupId]?.includes(o.optionId)))return reply(false);return reply(null,heard)}
    if(!nums.length)return [];
   }
  }

  /* ── 모두 빼기, 되돌리기 ── */
  const options=pick(seed.groups);
  if(!things.length&&(/(다|전부|모두|싹)(취소|빼|지워|비워)/.test(t)||/처음부터/.test(t))&&!options.length)return ops.some(o=>o.op==='CLEAR')?out:[...out,{op:'CLEAR',said:whole}];
  if(!things.length&&!options.length&&/^(아니)?(그냥)?(방금(거|것|건|꺼)?|그거|이거)?(은|는|을)?(취소|빼)/.test(t))return [...out,{op:'UNDO',said:whole}];

  const parts=windows(things);
  if(!parts.length){const o=unnamed();return o&&[...out,...o]}
  for(const p of parts){const o=order(p);if(!o)return null;out.push(...o)}
  return out;

  /** 같은 묶음에서 두 번 말했으면 마지막 것만. 겹치면 먼저 시작한 것이다. ‘안 맵게’는 ‘맵게’가 아니다 */
  function last(os){const l=os.filter((o,i)=>!os.some((q,j)=>j!==i&&q.groupId===o.groupId&&(group(o.groupId).max===1||q.optionId===o.optionId)&&touch(q.s,o.s)&&(q.s[0]<o.s[0]||q.s[0]===o.s[0]&&(q.s[1]>o.s[1]||q.s[1]===o.s[1]&&j<i))));return l.filter(o=>group(o.groupId).max>1||!l.some(q=>q!==o&&q.groupId===o.groupId&&q.s[0]>o.s[0]))}

  /** 메뉴마다 자기 말의 범위를 정한다. 세트에 붙은 음료는 그 세트의 선택이고, 전골과 함께 말한 밥은 밥 추가다 */
  function windows(list){
   const own=[],swap=/(으로|로)\S*(바꿔|바꾸|변경|교체)/.test(t);
   for(const n of list){const boss=own.findLast(o=>o.itemId)||list.find(m=>m!==n&&m.itemId&&m.s[0]>n.s[0]),gs=boss?group(boss.itemId&&item(boss.itemId).groupIds.find(id=>['drink','rice'].includes(id))):null;
    if(n.itemId&&gs&&!item(n.itemId).groupIds.includes(gs.groupId)){
     const hit=optionsIn(t,[gs]).some(o=>touch(o.s,n.s)),gap=boss.s[0]<n.s[0]?t.slice(boss.s[1],n.s[0]):t.slice(n.s[1],boss.s[1]);
     if(hit&&(gs.groupId==='rice'||/세트/.test(gap)&&!/(랑|하고)$/.test(gap)&&(boss.s[0]<n.s[0]?!new RegExp(`^(${Object.values(hints.numbers).flat().join('|')}|\\d)(?!(${units})?[은는])`).test(t.slice(n.s[1])):/^세트/.test(gap))||hit&&/^세트/.test(t.slice(n.s[1]))))continue}
    else if(!boss&&/세트/.test(t)&&recent()&&item(recent().itemId).groupIds.includes('drink')&&optionsIn(t,[group('drink')]).some(o=>touch(o.s,n.s)))continue;
    if(swap&&/^(은|는|을|를|말고)/.test(t.slice(n.s[1]))&&n!==list.at(-1))continue;
    own.push(n)}
   const ends=new RegExp(`이랑|랑|하고|하나씩?|둘|셋|넷|다섯|(?:[한두세네석넉]|\\d+)(?:${units})(?:씩)?`,'g');
   const edge=(a,b)=>{const g=t.slice(a.s[1],b.s[0]);let e=-1;for(const m of g.matchAll(ends))e=m.index+m[0].length;return e<0?b.s[0]:a.s[1]+e};
   const tail=t.match(/(다|모두|전부)(단품|세트|포장)\S*$/);
   return own.map((n,i)=>({...n,from:i?edge(own[i-1],n):0,to:own[i+1]?edge(n,own[i+1]):t.length,rest:tail&&own.length>1?tail.index:null,each:/씩/.test(t)&&own.length>1}));
  }

  /** 고를 수 없는 것을 말한 부분. “오트 우유 넣어”, “토마토 빼고”, “짜지 않게” */
  function missing(w,groups,mine){
   const ACT=/^(빼|없이|넣|추가|올려|뿌려|많이|듬뿍|적게|조금만|따로)/,got=[];
   words.forEach((x,i)=>{
    if(!inside(x.s,w)||mine&&touch(x.s,mine))return;
    if(/지않게$/.test(x.w)&&!pick(groups).some(o=>touch(o.s,x.s)))return got.push(x.s);
    if(/않게$/.test(x.w)&&/지$/.test(words[i-1]?.w)&&!pick(groups).some(o=>touch(o.s,x.s)))return got.push([words[i-1].s[0],x.s[1]]);
    if(!ACT.test(x.w)||ACT.test(words[i-1]?.w))return;
    let j=i-1;while(j>=0&&/^(좀|조금|더|꼭)$/.test(words[j].w))j--;const noun=words[j];
    if(!noun||noun.s[0]<w[0]||mine&&touch(noun.s,mine)&&!/(에|에다)$/.test(noun.w)&&noun.s[1]>mine[0]&&noun.s[0]<mine[1])return;
    if(nums.some(n=>touch(n.s,noun.s))||filler.has(noun.w)||GENERIC.test(noun.w))return;
    if(/^넣/.test(x.w)&&groups.some(g=>g.options.some(o=>/빼/.test(o.name)&&noun.w.startsWith(plain(o.name.split(' ')[0])))))return;/* 원래 들어가는 재료다 */
    let a=noun.s[0],b=x.s[1];const before=words[j-1];if(/^우유/.test(noun.w)&&before&&before.s[0]>=w[0]&&!(mine&&touch(before.s,mine)))a=before.s[0];
    for(let k=i+1;k<words.length&&ACT.test(words[k].w);k++)b=words[k].s[1];
    if(pick(groups).some(o=>touch(o.s,[a,b])&&!(o.optionId===group(o.groupId).defaultOptionId&&group(o.groupId).min===0)))return;
    got.push([a,b])});
   return got;
  }
  /** 이 범위에서 고른 것과 고를 수 없는 것 */
  function options4(it,w,mine){
   const gs=seed.groups.filter(g=>it.groupIds.includes(g.groupId)),un=missing(w,gs,mine);
   let os=last(pick(gs,w).filter(o=>!un.some(u=>touch(o.s,u))&&!(mine&&touch(o.s,mine)&&o.groupId!=='temp')));
   const chosen={};for(const o of os)(chosen[o.groupId]||=[]).push(o.optionId);
   const seen=visibleGroups(seed,it.itemId,chosen).map(g=>g.groupId),hidden=os.filter(o=>!seen.includes(o.groupId)&&group(o.groupId).visibleWhen.some(v=>chosen[v.groupId]));
   os=os.filter(o=>!hidden.includes(o));
   const foreign=pick(seed.groups.filter(g=>!it.groupIds.includes(g.groupId)),w).filter(o=>!(o.groupId==='temp'&&o.optionId==='ice')&&!['size','rice','serv'].includes(o.groupId)&&!(mine&&touch(o.s,mine))&&!un.some(u=>touch(o.s,u))&&!os.some(q=>touch(q.s,o.s))&&!names.some(n=>touch(n.s,o.s)));
   return {choices:os.map(choice),spans:os.map(o=>o.s),unsupported:[...un.map(s=>said(...s)),...[...hidden,...foreign].map(o=>said(...o.s))]};
  }

  /** 메뉴 이름을 말한 부분 하나 */
  function order(p){
   const w=[p.from,p.to],after=t.slice(p.s[1]),count=nums.filter(n=>inside(n.s,w)&&!lost(n.s)&&!inside(n.s,p.s)),name=said(...p.s);
   if(p.alt){const cs=last(pick(seed.groups,w).filter(o=>!touch(o.s,p.s)));return [{op:'ADD',itemId:null,name,quantity:count.find(n=>!cs.some(o=>touch(o.s,n.s)))?.v??null,choices:cs.map(choice),unsupported:[],said:said(...w)}]}
   const it=item(p.itemId),line=c.cart.findLast(l=>l.itemId===p.itemId),o=options4(it,w,p.s),free=count.filter(n=>!o.spans.some(s=>touch(s,n.s)));
   const removing=after.match(new RegExp(`^(은|는|을|를|도|만|이랑)?((${Object.values(hints.numbers).flat().join('|')}|\\d+)(${units})?만?)?(됐어요?|이제)?(빼(?!고\\S)|빼고$|취소|안먹|지워|없애|삭제|치워)`));
   if(removing)return [{op:'REMOVE',lineId:line?.lineId??null,name:line?null:name,count:line&&free[0]?.v<line.quantity?free[0].v:null,said:said(p.s[0],w[1])}];
   /* “라떼로 바꿔 줘”, “콜라를 사이다로 바꿔 줘” */
   if(/^(으로|로)\S*(바꿔|바꾸|변경|교체)/.test(after)&&c.cart.length){
    const from=all.find(n=>n.itemId!==p.itemId&&n.s[1]<=p.s[0]&&c.cart.some(l=>l.itemId===n.itemId)),src=from?c.cart.findLast(l=>l.itemId===from.itemId):recent();
    const drink=!from&&c.cart.find(l=>Object.entries(l.options).some(([g])=>g==='drink'))||null,as=drink&&pick([group('drink')],w).at(-1);
    if(as)return [{op:'CHANGE',lineId:drink.lineId,itemId:null,applyTo:null,quantity:null,choices:[choice(as)],without:[],unsupported:[],said:whole}];
    return [{op:'CHANGE',lineId:src?.lineId??null,itemId:p.itemId,applyTo:null,quantity:null,choices:o.choices,without:[],unsupported:o.unsupported,said:whole}];
   }
   const more=free.find(n=>new RegExp(`^(${units})?더`).test(t.slice(n.s[1])));
   if(line&&more)return [{op:'MORE',lineId:line.lineId,count:more.v,said:said(...w)}];
   if(line&&!free.length&&(o.choices.length||o.unsupported.length)&&/^(에|은|는|을|를)|바꿔|넣어|빼|추가해|해줘|해주/.test(after))return fix(line,o,w);
   if(line&&free.length&&/바꿔|바꾸/.test(after))return [{op:'CHANGE',lineId:line.lineId,itemId:null,applyTo:null,quantity:free.at(-1).v,choices:o.choices,without:[],unsupported:o.unsupported,said:said(...w)}];
   /* 처음 말한 수가 담을 개수다. 그 뒤의 “하나는 …”은 그만큼만 다르게 하라는 말이다 */
   const some=n=>new RegExp(`^(${units})?[은는]`).test(t.slice(n.s[1])),first=free.find(n=>!some(n)),diff=free.filter(n=>n!==first&&some(n)&&(!first||n.s[0]>first.s[0])),main=[w[0],diff[0]?.s[0]??w[1]];
   if(!want&&!nums.length&&!o.choices.length&&words.length>names.length+2)return null;
   const m=diff.length?options4(it,main,p.s):o,tail=p.rest!=null&&w[1]<=p.rest?options4(it,[p.rest,t.length]):null,shared=p.each&&!first?nums.find(n=>n.s[0]>p.s[1]):null;
   ops.new=(ops.new||0)+1;const id='new_'+ops.new;
   return [{op:'ADD',itemId:p.itemId,name,quantity:first?.v??shared?.v??null,choices:[...m.choices,...(tail?.choices||[])],unsupported:m.unsupported,said:said(main[0],tail||shared?t.length:main[1])},
    ...diff.map((n,i)=>{const s=[n.s[0],diff[i+1]?.s[0]??w[1]],d=options4(it,s);return {op:'CHANGE',lineId:id,itemId:null,applyTo:n.v,quantity:null,choices:d.choices,without:[],unsupported:d.unsupported,said:said(...s)}})];
  }
  function recent(){return c.cart.find(l=>l.lineId===c.lastChange?.lineId)||(c.cart.length===1?c.cart[0]:null)}
  /** 담은 줄 하나의 선택을 고친다. 골랐던 것을 빼 달라는 말이면 거둔다 */
  function fix(line,o,w,applyTo=null){
   const without=[];
   for(const g of seed.groups.filter(g=>g.max>1&&line.options[g.groupId]))for(const id of line.options[g.groupId]){
    const x=g.options.find(x=>x.optionId===id),key=[x.name,x.easyName,...(x.aliases||[])].map(a=>plain(a.split(/\s+/)[0])).find(k=>k.length>1&&t.slice(...w).includes(k)),adds=/빼|적|덜/.test(x.name);if(!key)continue;
    const i=w[0]+t.slice(...w).indexOf(key),m=t.slice(i).match(adds?/^\S{0,8}?(넣어|취소)/:/^\S{0,8}?(빼|취소|없이)/);if(m)without.push({groupId:g.groupId,optionIds:[id],said:said(i,i+m[0].length)})}
   const gone=x=>without.some(q=>q.groupId===x.groupId&&q.optionIds[0]===x.optionIds[0]);
   return [{op:'CHANGE',lineId:line.lineId,itemId:null,applyTo,quantity:null,choices:o.choices.filter(x=>!gone(x)),without,unsupported:without.length?[]:o.unsupported,said:said(...w)}];
  }

  /** 메뉴 이름이 없는 말. 방금 담은 것이나 하나뿐인 줄을 고친다 */
  function unnamed(){
   const w=[0,t.length],free=nums.filter(n=>!lost(n.s)),line=recent(),more=free.find(n=>new RegExp(`^(${units})?더`).test(t.slice(n.s[1])));
   if(more)return [{op:'MORE',lineId:line?.lineId??null,count:more.v,said:whole}];
   const heard=last(options),fresh=ops.new&&ops.findLast(o=>o.op==='ADD'&&o.itemId),both=/둘다|모두|전부|다(?=\S)/.test(t)&&!/다(시|른)/.test(t);
   const some=free.find(n=>new RegExp(`^(${units})?[은는만]`).test(t.slice(n.s[1]))&&!heard.some(o=>touch(o.s,n.s)));
   if(fresh&&some){const o=options4(item(fresh.itemId),w);return [{op:'CHANGE',lineId:'new_'+ops.new,itemId:null,applyTo:some.v,quantity:null,choices:o.choices,without:[],unsupported:o.unsupported,said:whole}]}
   const fits=l=>heard.some(o=>item(l.itemId).groupIds.includes(o.groupId));
   if(heard.length&&c.cart.length){
    const lines=c.cart.filter(fits),targets=both&&lines.length>1?lines:[line&&fits(line)?line:lines.length===1?lines[0]:null];
    if(targets[0])return targets.flatMap(l=>fix(l,options4(item(l.itemId),w),w,some?.v??(both&&targets.length===1?l.quantity:null)));
    return line?[{op:'CHANGE',lineId:line.lineId,itemId:null,applyTo:null,quantity:null,choices:[],without:[],unsupported:heard.map(o=>said(...o.s)),said:whole}]:[];
   }
   const back=line&&fix(line,options4(item(line.itemId),w),w);if(back?.[0].without.length)return back;
   const no=missing(w,[]);
   if(line&&no.length)return [{op:'CHANGE',lineId:line.lineId,itemId:null,applyTo:null,quantity:null,choices:[],without:[],unsupported:no.map(s=>said(...s)),said:whole}];
   if(line&&free.length===1&&new RegExp(`^(아니|아)*(\\S{1,4}말고)?(${Object.values(hints.numbers).flat().join('|')}|\\d+)(${units})?(으로|로)?(만)?(해|줘|주|요|이요|할|바꿔|$)`).test(t))return [{op:'CHANGE',lineId:line.lineId,itemId:null,applyTo:null,quantity:free[0].v,choices:[],without:[],unsupported:[],said:whole}];
   const un=(want||nums.length||/요$/.test(t))&&words.length<7?unknown():null;
   return un&&(nums.length||want)?[{op:'ADD',itemId:null,name:un.name,quantity:free.find(n=>!touch(n.s,un.s))?.v??null,choices:last(options).filter(o=>!touch(o.s,un.s)).map(choice),unsupported:[],said:whole}]:[];
  }
 }
}
