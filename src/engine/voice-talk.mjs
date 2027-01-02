/* 정해진 일(voice.mjs 의 decide)을 손님에게 보일 말로 바꾼다. 메뉴판에 적힌 사실만 말하고, 모르면 직원에게 넘긴다 */
import {priceSelection,visibleGroups} from '../../contracts/price.mjs';
import {won} from './util.mjs';

const NUMBER=['','한','두','세','네','다섯','여섯','일곱','여덟','아홉'];
export const count=(n,unit)=>n<10?`${NUMBER[n]} ${unit}`:`${n}${unit}`;
/** 받침에 맞는 조사. josa('쿠키','을','를') → 쿠키를 */
export function josa(word,withTail,without){const c=word.replace(/[^가-힣0-9A-Za-z]/g,'').slice(-1).charCodeAt(0)-0xac00,tail=c>=0?c%28:0;return word+(tail&&!(withTail==='으로'&&tail===8)?withTail:without)}
const ends=w=>josa(w,'이에요','예요'),short=o=>o.summaryName||o.easyName;

export function talker({seed,stock,total,number,pickup}){
 const item=id=>seed.items.find(i=>i.itemId===id),group=id=>seed.groups.find(g=>g.groupId===id),name=l=>item(l.itemId).easyName;
 const sold=k=>stock.some(s=>s.targetKey===k&&s.soldOut),gone=id=>sold('item:'+id);
 const amount=l=>item(l.itemId).hideQuantity?'':count(l.quantity,item(l.itemId).unit);
 const picked=l=>visibleGroups(seed,l.itemId,l.options).flatMap(g=>g.options.filter(o=>l.options[g.groupId]?.includes(o.optionId)&&!(g.min===0&&o.optionId===g.defaultOptionId)));
 /* 아직 고르지 않은 묶음은 기본값으로 셈한다 */
 const filled=l=>{const options={...l.options};for(const id of item(l.itemId).groupIds){const g=visibleGroups(seed,l.itemId,options).find(g=>g.groupId===id);if(g?.min&&!options[id]?.length)options[id]=item(l.itemId).defaultOptions?.[id]||[g.defaultOptionId||g.options[0].optionId]}return {...l,options}};
 const price=l=>{const p=priceSelection(seed,filled(l));return p.ok?p.unitPriceWon*l.quantity:item(l.itemId).priceWon*l.quantity},sum=ls=>ls.reduce((n,l)=>n+price(l),0);
 const line=l=>({selection:{itemId:l.itemId,options:l.options,quantity:l.quantity},label:name(l),detail:picked(l).map(o=>/^\d/.test(o.note||'')?`${short(o)} ${o.note}`:short(o)).join(' · '),lineAmountWon:price(l)});
 /* “차갑게”처럼 어떻게를 말하는 것은 줄인다. 같은 메뉴가 두 줄이면 무엇이 다른지 들리게 다 읽는다 */
 const spoken=(l,_,ls)=>[name(l),...picked(l).map(short).filter(n=>!/(게|으로)$/.test(n)||ls.filter(q=>q.itemId===l.itemId).length>1),amount(l)].filter(Boolean).join(' ');
 const nice=ls=>ls.map(i=>i.easyName).join(', ');
 const example=`“${item(seed.categories[0].itemIds[0]).easyName} 하나 줘”처럼 말해 보세요.`;

 function add(lines){const w=sum(lines);return {speak:`${lines.map(spoken).join(', ')} 담았어요. ${won(w)}이에요.`,lines:lines.map(line),totalAmountWon:w}}

 /* 고친 것을 말하는 법. “얼음을 뺐어요”, “큰 컵으로 바꿨어요” */
 const done=o=>{const n=short(o),out=n.match(/^(.+) (없이|빼기)$/),put=n.match(/^(.+?)( 추가|(?<=시럽))$/);return out?['에서',`${josa(out[1],'을','를')} 뺐어요`]:put?['에',`${josa(put[1],'을','를')} 넣었어요`]:[null,`${/(게|로)$/.test(n)?n:josa(n,'으로','로')} 바꿨어요`]};
 function change(commands,before){
  const labels=[],said=[],find=id=>before.find(l=>l.lineId===id);
  for(const c of commands){
   if(c.op==='ADD'){const a=add(c.lines);labels.push(c.lines.map(spoken).join(', '));said.push(a.speak.replace(/\.$/,''));continue}
   if(c.op==='CLEAR'){labels.push('모두 빼기');said.push('담은 메뉴를 모두 뺐어요');continue}
   if(c.op==='SET_FULFILLMENT'){const w=c.fulfillment==='TAKEOUT'?'포장으로':'먹고 가기로';labels.push(w);said.push(`${w} 할게요`);continue}
   const l=find(c.lineId),n=name(l);
   if(c.op==='REMOVE'){labels.push(`${n} 빼기`);said.push(`${josa(n,'을','를')} 뺐어요`)}
   if(c.op==='SET_QUANTITY'){const q=count(c.quantity,item(l.itemId).unit);labels.push(`${n} ${q}`);said.push(`${josa(n,'은','는')} ${ends(q)}`)}
   if(c.op==='SET_OPTIONS'){
    const was=picked(l).map(o=>o.optionId),now=picked({...l,options:c.options}),fresh=now.filter(o=>!was.includes(o.optionId)),off=picked(l).filter(o=>!now.some(x=>x.optionId===o.optionId)),who=c.applyQuantity?`${n} ${count(c.applyQuantity,item(l.itemId).unit)}만`:n;
    labels.push([who,...(fresh.length?fresh.map(short):off.map(o=>`${short(o)} 취소`))].join(' '));
    const told=fresh.map(done);
    said.push(told.length?`${c.applyQuantity?who:told[0][0]?n+told[0][0]:josa(n,'을','를')} ${told.map(d=>d[1]).join(', ')}`:off.length?`${c.applyQuantity?who:n+'에서'} ${off.map(o=>josa(short(o),'을','를')).join(', ')} 취소했어요`:'이미 그렇게 담았어요');
   }
  }
  return {label:labels.join(', '),speak:said.join('. ')+'.'};
 }

 const missing=l=>visibleGroups(seed,l.itemId,l.options).filter(g=>g.min>0&&!l.options[g.groupId]?.length);
 function ask(itemId,groupId,held){
  const g=group(groupId),l=held.find(l=>l.itemId===itemId&&missing(l).some(m=>m.groupId===groupId))||{itemId,options:{}},options=visibleGroups(seed,itemId,l.options).find(x=>x.groupId===groupId)?.options||g.options,question=g.question||`${josa(g.easyName,'은','는')} 어떻게 드릴까요?`,also=[...new Set(held.map(h=>h.itemId).filter(id=>id!==itemId))].map(id=>item(id).easyName);
  return {speak:question,itemId,easyName:item(itemId).easyName,...(also.length?{also}:{}),groupId,question,options:options.map(o=>({optionId:o.optionId,easyName:o.easyName,note:o.note??null,priceDeltaWon:o.priceDeltaWon,soldOut:sold(`option:${groupId}:${o.optionId}`)})),remaining:Math.max(0,held.reduce((n,l)=>n+missing(l).length,0)-1)};
 }

 function offer(r){
  const l=r.held.find(l=>l.itemId===r.offerItem&&JSON.stringify(l.options)===JSON.stringify(r.offerOptions))||{itemId:r.offerItem,options:r.offerOptions,quantity:1},n=name(l);let title,difference;
  if(r.reason==='NOT_SOLD'||r.reason==='SOLD_OUT')({title,note:difference}=r.alternative);
  else if(r.reason==='HEARD_SIMILAR'){title=`${n} 말씀이세요?`;difference='비슷한 이름으로 들었어요'}
  else{
   const u=r.unsupported[0],near=picked(l).find(o=>/조금|적게/.test(o.easyName)&&u.includes(o.easyName.split(' ')[0])||/우유/.test(u)&&o.priceDeltaWon&&/우유|두유/.test(o.easyName));
   if(near&&/우유/.test(u)){const m=u.match(/\S*\s*우유/)[0];title=`${josa(m,'은','는')} 없어요. ${josa(near.easyName,'으로','로')} 바꿔 드릴까요?`;difference=`${won(near.priceDeltaWon)} 추가${near.note?`, ${josa(near.note,'이','가')} 들어가요`:''}`}
   else if(near){title=`${josa(near.easyName.split(' ')[0],'은','는')} 조금만 넣을 수 있어요. 그렇게 드릴까요?`;difference='다 빼야 하면 직원을 불러 주세요'}
   else{title=`${josa(`‘${u}’`,'은','는')} 고를 수 없어요. 그대로 담을까요?`;difference='꼭 필요하면 직원을 불러 주세요'}
  }
  return {speak:`${title} ${difference}.`,reason:r.reason,title,difference,line:line(l)};
 }

 /* ── 물어본 말에 답하기 ── */
 const staff=(title,text,speak)=>({title,text,speak,staffSuggested:true});
 const plainTell=(title,text='',more={})=>({title,text,speak:[title,text].filter(Boolean).map(s=>/[.?!]$/.test(s)?s:s+'.').join(' '),staffSuggested:false,...more});
 const onSale=seed.items.filter(i=>i.active&&!gone(i.itemId));
 const PLACES=[[/화장실/,'화장실'],[/주차/,'주차'],[/와이파이|비밀번호/,'와이파이'],[/물/,'물']];
 /* 아직 고르지 않아서 값이 정해지지 않은 묶음. 공깃밥은 따로 시키는 것이라 보지 않는다 */
 const openPrice=(i,chosen={})=>visibleGroups(seed,i.itemId,filled({itemId:i.itemId,options:chosen,quantity:1}).options).find(g=>g.min>0&&g.groupId!=='rice'&&!chosen[g.groupId]&&g.options.some(o=>o.priceDeltaWon));
 function priceTell(i,q){
  const n=q.quantity||1,chosen=Object.fromEntries((q.choices||[]).map(c=>[c.groupId,c.optionIds])),unit=n>1?count(n,i.unit):'',addable={itemId:i.itemId,options:chosen,quantity:n};
  /* 고르는 데 따라 값이 다르면 다 말하고, 정해 말했으면 그 값만 말한다 */
  const open=openPrice(i,chosen);
  const w=options=>won(price({itemId:i.itemId,options,quantity:n})),said=Object.entries(chosen).flatMap(([g,ids])=>group(g).options.filter(o=>ids.includes(o.optionId)&&o.priceDeltaWon!=null&&group(g).options.some(x=>x.priceDeltaWon)).map(short));
  if(!open){const v=w(chosen),who=[i.easyName,...said,unit].filter(Boolean).join(' ');return {speak:`${josa(who,'은','는')} ${v}이에요.`,title:`${i.easyName} 값이에요`,text:[...said,unit,v].filter(Boolean).join(' '),items:[i.itemId],addable,staffSuggested:false}}
  const each=open.options.map(o=>`${short(o)} ${w({...chosen,[open.groupId]:[o.optionId]})}`);
  return {speak:`${josa(i.easyName,'은','는')} ${unit?unit+'에 ':''}${each.join(', ')}이에요.`,title:`${i.easyName}${unit?' '+unit:''} 값이에요`,text:each.join(' · '),items:[i.itemId],addable,staffSuggested:false};
 }
 /* 묻던 것이 아래에 있으면(open) 사진을 눌러 담지 못한다. 고르던 것이 없어지기 때문이다. 말로는 함께 담을 수 있다 */
 function answer(q,heard,open){
  const show=(title,items,text='어떤 걸로 드릴까요?')=>plainTell(title,open?'담고 싶은 메뉴는 이름을 말씀해 주세요.':text,{items:items.map(i=>i.itemId)});
  const i=item(q.itemId),f=i?.facts||{},ask=q.ask||{},pack=group('pack'),size=group('size'),own=i&&!gone(i.itemId)?{items:[i.itemId],addable:{itemId:i.itemId,options:{},quantity:1}}:i?{items:[i.itemId]}:{};
  const unknown=()=>staff('그건 제가 잘 몰라요','직원에게 물어봐 주세요.','그건 제가 잘 몰라요. 직원을 불러 드릴까요?');
  switch(q.topic){
   case 'PLACE':{const p=PLACES.find(([r])=>r.test(ask.said||heard))?.[1]||'매장 안내';return staff(p,'직원에게 물어봐 주세요.',`${josa(p,'은','는')} 직원이 알려 드릴게요. 불러 드릴까요?`)}
   case 'INGREDIENT':return staff('재료는 직원이 정확히 알려 드릴게요','알레르기가 있으시면 주문하기 전에 꼭 확인해 주세요.','재료는 직원이 정확히 알려 드릴게요. 불러 드릴까요?');
   case 'OTHER':return unknown();
   case 'TOTAL':{const t=total(q.after);return t?plainTell(`모두 ${won(t)}이에요`):plainTell('아직 담은 메뉴가 없어요','메뉴 이름을 말씀하시면 값을 알려 드릴게요.')}
   case 'PAY_METHOD':return /현금|상품권/.test(ask.said||heard)?plainTell('네, 돼요. 현금과 상품권은 직원이 받아요','메뉴를 고르고 결제 화면에서 ‘현금’을 누르시면 직원이 와요.'):/포인트|적립|쿠폰|할부/.test(ask.said||heard)?unknown():plainTell('네, 돼요','메뉴를 다 고르시면 카드나 휴대폰으로 내실 수 있어요.');
   case 'PICKUP':return plainTell(`번호판에 번호가 뜨면 ${pickup}에서 받으세요`,number?`번호는 ${number}번이에요.`:'결제하면 주문 번호가 나와요.');
   case 'PRICE':{
    if(i)return priceTell(i,ask);
    const c=ask.choices?.[0],o=c&&group(c.groupId).options.find(o=>c.optionIds.includes(o.optionId));if(o)return plainTell(`${josa(o.easyName,'은','는')} ${o.priceDeltaWon?won(o.priceDeltaWon)+'을 더 내요':'값이 같아요'}`);return unknown()}
   case 'SIZE':{
    if(!i||i.groupIds.includes('size'))return size?plainTell(size.options.map(o=>`${josa(o.easyName,'은','는')} ${o.note}`).join(', ')+'예요','컵 굵기는 같고 높이가 달라요.',own):unknown();
    if(i.groupIds.includes('serv'))return plainTell('두 분부터 네 분까지 드실 양으로 고르실 수 있어요',group('serv').options.map(o=>`${o.easyName} ${won(i.priceWon+o.priceDeltaWon)}`).join(' · '),own);
    const per=i.serving?.split(' · ')[0]||i.note;return per?plainTell(`한 ${i.unit}에 ${ends(per.replace(/(이에요|예요)$/,''))}`,'',own):unknown()}
   case 'SET':{if(!pack)return unknown();const [,set,big]=pack.options;return /커|다르|달라|차이/.test(ask.said||heard)?plainTell('버거는 그대로예요. 감자튀김과 음료만 커져요',`큰 세트는 세트보다 ${won(big.priceDeltaWon-set.priceDeltaWon)} 더 내요.`):plainTell('세트에는 햄버거, 감자튀김, 음료가 들어 있어요',`햄버거만 드실 때보다 ${won(set.priceDeltaWon)} 더 내요.`)}
   case 'COFFEE':{
    if(ask.filter==='DECAF'){const l=onSale.filter(i=>/카페인 뺀|디카페인/.test(i.easyName+i.name));return l.length?show(josa(nice(l),'이 있어요','가 있어요'),l,'이걸로 드릴까요?'):unknown()}
    if(i)return f.coffee==null?unknown():plainTell(f.coffee?'네, 커피가 들어가요':'아니요, 커피는 안 들어가요','',own);
    const l=['choco','citron','lemon'].map(item).filter(i=>i&&!gone(i.itemId));return l.length?show(`커피가 안 들어간 건 ${ends(nice(l))}`,l):unknown()}
   case 'SPICY':{
    if(i)return f.hot==null?unknown():plainTell(['안 매워요','조금 매워요','매워요'][f.hot],i.groupIds.includes('spicy')?'덜 맵게 해 드릴 수도 있어요.':'',own);
    const no=ask.filter==='NOT_SPICY',l=onSale.filter(i=>(no?i.facts.hot===0:i.facts.hot>0)&&(i.groupIds.includes('pack')||i.facts.rice)).slice(0,3);return l.length?show(`${no?'안 매운':'매운'} 건 ${ends(nice(l))}`,l):unknown()}
   case 'RICE':{
    const bowl=item('gong');if(!bowl)return unknown();if(i&&!f.rice)return unknown();
    return f.rice==='BOWL_INCLUDED'?plainTell('네, 밥 한 공기가 같이 나와요','',own):f.rice==='IN_DISH'?plainTell('네, 밥이 들어간 음식이에요','',own):f.rice==='SEPARATE'?plainTell(`밥은 따로예요. 한 공기에 ${won(bowl.priceWon)}이에요`,i.groupIds.includes('rice')?'담으실 때 밥도 같이 고르실 수 있어요.':'',own):plainTell('찌개에는 밥 한 공기가 같이 나와요',`전골과 국수는 밥이 따로예요. 한 공기에 ${won(bowl.priceWon)}이에요.`)}
   case 'RECOMMEND':{const cheap=/싼|저렴/.test(ask.said||heard),l=cheap?[...onSale].sort((a,b)=>a.priceWon-b.priceWon).slice(0,3):seed.categories[0].itemIds.map(item).filter(i=>i&&!gone(i.itemId)).slice(0,3);return show(`${cheap?'값이 가장 싼 메뉴는':'많이 드시는 메뉴는'} ${ends(nice(l))}`,l)}
   case 'AVAILABLE':{
    if(!i)return unknown();if(gone(i.itemId))return plainTell(`${josa(i.easyName,'은','는')} 오늘 다 팔렸어요`,'다른 메뉴를 골라 주세요.');
    if(i.unit==='잔'&&!i.groupIds.includes('temp')&&/따뜻|뜨거|뜨겁|핫/.test(ask.said||heard))return plainTell('따뜻한 건 없어요. 차가운 것만 있어요','',own);
    const cs=(ask.choices||[]).flatMap(c=>group(c.groupId).options.filter(o=>c.optionIds.includes(o.optionId)&&i.groupIds.includes(c.groupId)));
    return plainTell(cs.length?`네, 돼요. ${cs.map(o=>o.easyName).join(', ')} 드릴 수 있어요`:'네, 있어요',i.note&&!/요$/.test(i.note)?`${ends(i.note)}.`:i.note?i.note+'.':'',{...own,...(own.addable?{addable:{...own.addable,options:Object.fromEntries((ask.choices||[]).filter(c=>i.groupIds.includes(c.groupId)).map(c=>[c.groupId,c.optionIds]))}}:{})})}
   case 'KEPT':return plainTell('네, 그대로 둘게요','천천히 골라 보세요.');
   case 'NOT_IN_CART':return plainTell(q.name?`${josa(q.name,'은','는')} 담은 메뉴에 없어요`:'담은 메뉴에 없어요');
   case 'WHICH':return q.items?.length?plainTell(q.op?.op==='REMOVE'?'어떤 메뉴를 뺄까요?':'어떤 메뉴요?','이름을 말씀하시거나 눌러 주세요.',{items:[...new Set(q.items)]}):plainTell('아직 담은 메뉴가 없어요','먼저 드실 메뉴를 골라 주세요.');
   /* 두 메뉴가 함께 쓰는 이름을 말했다. 시킨 것이면(ops) 어느 것인지 묻고, 물어본 것이면 값만 알려 준다 */
   case 'WHICH_ITEM':{
    const of=q.items.map(item),shared=`${josa(`‘${q.word}’`,'이라고','라고')} 부르는 메뉴가 ${count(of.length,'가지')}예요`;
    if(q.ops){
     /* 묻는 메뉴 말고 함께 들고 있는 것. 이름이 겹쳐 다음에 물을 것은 손님이 부른 이름으로 적는다. 팔지 않아 다른 것을 권할 것은 적지 않는다 */
     const asked=q.ops.find(o=>o.which&&o.op!=='ASK'),also=[...new Set([...q.ops.filter(o=>o.op==='ADD'&&o!==asked).map(o=>o.itemId?item(o.itemId).easyName:o.which&&o.name),...(q.keep?.held||[]).filter(l=>!['NOT_SOLD','SOLD_OUT'].includes(l.offered?.reason)).map(name)].filter(Boolean))];
     return {...plainTell('어떤 메뉴로 드릴까요?',`${shared}. 이름을 말씀하시거나 눌러 주세요.`,{items:q.items}),...(also.length?{also}:{}),speak:`어떤 메뉴로 드릴까요? ${josa(nice(of),'이','가')} 있어요.`};
    }
    const from=i=>!!openPrice(i),cost=i=>won(i.priceWon)+(from(i)?'부터':'');
    return {...plainTell(shared,of.map(i=>`${i.easyName} ${cost(i)}`).join(' · '),{items:q.items}),speak:`${of.map(i=>`${josa(i.easyName,'은','는')} ${cost(i)}`).join(', ')}${from(of.at(-1))?'예요':'이에요'}.`};
   }
   case 'TOO_MANY':return staff('한 번에 담을 수 있는 수량을 넘었어요','많이 필요하시면 직원에게 말씀해 주세요.','한 번에 담을 수 있는 수량을 넘었어요. 직원을 불러 드릴까요?');
   case 'NO_SUCH_OPTION':return q.unsupported?.length?staff(`${josa(`‘${q.unsupported[0]}’`,'은','는')} 고를 수 없어요`,'꼭 필요하면 직원을 불러 주세요.',`${josa(`‘${q.unsupported[0]}’`,'은','는')} 고를 수 없어요. 꼭 필요하면 직원을 불러 주세요.`):plainTell('그 메뉴에서는 고를 수 없어요','따뜻한 음료에는 얼음이 안 들어가요. 차가운 걸로 바꾸시려면 “차갑게”라고 말씀해 주세요.');
   case 'EMPTY_CART':return plainTell('먼저 드실 메뉴를 골라 주세요');
   case 'SOLD_OUT':return plainTell(`${josa(q.name,'은','는')} 오늘 다 팔렸어요`,'다른 걸로 골라 주세요.');
  }
 }
 function retry(r){
  if(r.reason==='STALE_QUESTION')return {speak:'다시 한번 말해 주세요.',reason:r.reason,title:'그 물음은 지나갔어요',text:example};
  if(r.name)return {speak:`${josa(r.name,'은','는')} 못 찾았어요. 메뉴 이름만 다시 말씀해 주세요.`,reason:r.reason,title:`${josa(r.name,'은','는')} 못 찾았어요`,text:'메뉴 이름만 짧게 다시 말씀해 주시거나, 화면에서 골라 주세요.'};
  return {speak:'다시 한번 말해 주세요.',reason:r.reason,title:'잘 못 들었어요',text:example};
 }
 const POINT={PAY_BUTTON:'결제하려면 여기를 누르세요.',CARD_SLOT:'화면 바로 아래, 불이 켜진 곳에 카드를 꽂아 주세요.',MENU:'먼저 드실 메뉴를 골라 주세요.'};
 /** 장바구니를 바꾸지 않는 답. 이어서 보일 것(then)에도 쓴다 */
 function side(r,heard,open){
  if(r.next==='TELL')return {next:'TELL',topic:r.topic,...answer(r,heard,open)};
  if(r.next==='POINT')return {next:'POINT',speak:POINT[r.target]||`이미 결제했어요.${number?` 번호는 ${number}번이에요.`:''}`,target:r.target};
  if(r.next==='OPEN_PAYMENT'){const t=won(total(r.after));return {next:'OPEN_PAYMENT',speak:{REVIEW:`모두 ${t}이에요. 맞으면 결제하기를 눌러 주세요.`,PAY:'어떻게 결제하시겠어요?',CARD:`${t}이에요. 화면 아래에 카드를 꽂아 주세요.`,CASH:'현금은 직원이 받아요.'}[r.screen],screen:r.screen}}
  if(r.next==='STAFF')return {next:'STAFF',speak:'직원을 불러 드릴까요?',askedText:heard};
  return {next:'RETRY',...retry(r)};
 }
 return {add,change,ask,offer,side,name,gone,sold,item,group};
}
