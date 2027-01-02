/* 키오스크처럼 이어 말한다. 떠 있는 창의 번호를 함께 보내고, 답대로 담고 고친다.
   '>apple'은 그 단추를, '>안 담기'는 ‘안 담을래요’를, '>닫기'는 알림 창의 닫기를 누른 것이다 */
import * as V from '../../contracts/voice.mjs';
import {loadContract} from '../../tools/contract.mjs';
import {world} from './world.mjs';

/** 비교하기 쉬운 글로. 고르지 않아도 되는 묶음의 기본값은 뺀다 */
export const key=(seed,lines)=>lines.map(l=>{const o=Object.entries(l.options).filter(([g,v])=>{const q=seed.groups.find(q=>q.groupId===g);return v.length&&!(q.min===0&&v[0]===q.defaultOptionId)}).map(([g,v])=>g+'='+v.join('+')).sort().join(',');return `${l.itemId}${o?' '+o:''} x${l.quantity}`}).sort().join('; ');
/** 대답할 때까지 남는 창. 나머지는 그 위에 잠깐 뜨는 알림이다 */
const asks=a=>['ASK','OFFER'].includes(a.next)||a.topic==='WHICH_ITEM'&&!!a.questionId;

export async function talk(store,says,{contract=loadContract(),sold=[]}={}){
 const w=world({contract}),seed=contract.seeds[store],me=await w.device(store),s=await me.call('POST','/v1/sessions',{storeId:store,channel:'KIOSK'});
 for(const id of sold)await w.dummy('PUT',`stock/${store}/item:${id}`,{soldOut:true});
 let cart=await me.call('GET','/v1/carts/'+s.cartId),ask=null,note=null,r;const log=[];
 for(const raw of says){
  const open=note?.questionId?note:ask,tap=raw[0]==='>'&&raw.slice(1);
  if(tap==='닫기'){note=null;continue}
  if(tap)r=await me.call('POST',`/v1/voice/questions/${open.questionId}/answer`,tap==='안 담기'?{accepted:false}:{optionId:tap});
  else r=await me.say({...s,cartRevision:cart.revision},V.fixNames(raw,{seed,hints:contract.hints}).text,{pending:open&&{questionId:open.questionId,groupId:open.groupId??null,optionIds:(open.options||[]).map(o=>o.optionId)},lastChange:cart.lastChange});
  if(r.next==='ADD')cart=await me.add(cart,r.lines.map(l=>l.selection));
  else if(r.next==='CHANGE')cart=(await me.change(cart,{op:'MANY',commands:r.commands})).body;
  else if(r.next==='UNDO')cart=(await me.change(cart,{op:'UNDO',undoOf:r.undoOf})).body;
  if(asks(r)){ask=r;note=null}
  else if(['ADD','CHANGE','UNDO'].includes(r.next)||r.topic==='KEPT')ask=note=null;
  else if(r.next!=='RETRY'&&r.topic!=='OTHER')note=r;
  log.push(`“${raw}” → ${r.next}${r.topic?' '+r.topic:''} {${key(seed,cart.lines)}}`);
 }
 return {end:key(seed,cart.lines),last:r,log};
}
