/* 말로 주문. 할 일 목록을 손님 말과 견주고 다음에 할 일을 정하는 계산은 contracts/voice.mjs 그대로다. 장바구니는 바꾸지 않는다 */
import * as V from '../../contracts/voice.mjs';
import {priceSelection} from '../../contracts/price.mjs';
import {fail,clone} from './core.mjs';
import {activeSession} from './cart.mjs';
import {interpret} from './voice-rules.mjs';
import {talker,josa} from './voice-talk.mjs';

const ASKS=new Set(['PRICE','TOTAL','SIZE','SPICY','RICE','COFFEE','SET','AVAILABLE','RECOMMEND','PAY_METHOD','PICKUP','INGREDIENT','PLACE','OTHER']);
const cartOf=c=>c.lines.map(l=>({lineId:l.lineId,itemId:l.itemId,options:l.options,quantity:l.quantity}));
/** 화면에 보여 줄, 들은 말. 앞의 ‘어…’와 끝의 느낌표를 뗀다 */
const tidy=t=>t.trim().replace(/^((어|음|저|저기|그)[….,~]+\s*)+/,'').replace(/[!.~]+$/,'');

function talkFor(x,session,cart){
 const seed=x.catalog(cart.storeId,cart.catalogVersion),stock=x.stock(cart.storeId),order=Object.values(x.db.orders).filter(o=>o.sessionId===session.sessionId&&o.ticket).at(-1);
 const total=lines=>(lines||cart.lines).reduce((n,l)=>{const p=priceSelection(seed,l);return n+(p.ok?p.lineAmountWon:0)},0);
 return {seed,stock,talk:talker({seed,stock,total,number:order?.ticket.number,pickup:x.store(cart.storeId).settings.pickupLabel})};
}
/** 다 팔린 것은 담겠다고 하지 않는다. 고를 것이 남은 묶음이면 다시 묻는다 */
function checkStock(r,{seed,talk}){
 const lines=r.next==='ADD'?r.lines:r.next==='CHANGE'?r.commands.flatMap(c=>c.lines||(c.op==='SET_OPTIONS'?[{itemId:r.itemOf(c.lineId),options:c.options}]:[])):r.next==='OFFER'||r.next==='ASK'?r.held:[],tell=name=>({next:'TELL',topic:'SOLD_OUT',name,cart:r.cart});
 for(const l of lines){
  if(talk.gone(l.itemId)){const n=talk.name(l),alt=seed.alternatives.find(a=>a.names.some(k=>V.plain(n).includes(V.plain(k)))&&!talk.gone(a.itemId));return alt?{next:'OFFER',reason:'SOLD_OUT',alternative:alt,offerItem:alt.itemId,offerOptions:alt.options||{},held:[{itemId:alt.itemId,options:alt.options||{},quantity:l.quantity||1}],cart:r.cart}:tell(n)}
  for(const g in l.options)for(const id of l.options[g])if(talk.sold(`option:${g}:${id}`))return tell(talk.group(g).options.find(o=>o.optionId===id).easyName);
 }
 return r;
}
/** 정한 일 → 계약의 VoiceResult. 물음이면 기억해 둔다 */
function present(x,r,{session,cart,from,heard,seed,stock,talk,open=null}){
 const {db}=x,base={utteranceId:from.utteranceId,heardText:heard,expectedRevision:from.expectedRevision},actionId='act_'+from.utteranceId.slice(4),rest=(r.then||[]).map(t=>({...t,after:t.after||(['ADD','CHANGE'].includes(r.next)?r.cart:undefined)}));
 const then=rest.length?{then:rest.map(t=>{const {items,addable,askedText,reason,...v}=talk.side(t,heard);return v})}:{};
 const question=(kind,more={})=>{for(const q of Object.values(db.questions))if(q.sessionId===session.sessionId&&q!==open)delete db.questions[q.questionId];
  const q={questionId:x.id('qst'),sessionId:session.sessionId,cartRevision:cart.revision,kind,groupId:r.askGroup??null,optionIds:r.askGroup?talk.group(r.askGroup).options.map(o=>o.optionId):[],held:clone(r.held||[]),steps:clone(r.steps||[]),then:clone(r.then||[]),utteranceId:from.utteranceId,expectedRevision:from.expectedRevision,heard,answered:false,...clone(more)};
  db.questions[q.questionId]=q;return q.questionId};
 switch(r.next){
  case 'ADD':return {next:'ADD',...base,actionId,...talk.add(r.lines),...then};
  case 'CHANGE':{const commands=r.commands.map(c=>c.lineId===null?null:c).filter(Boolean);return {next:'CHANGE',...base,actionId,commands,...talk.change(commands,cartOf(cart)),...then}}
  case 'UNDO':{const l=from.lastChange,line=cart.lines.find(q=>q.lineId===l.lineId);return {next:'UNDO',...base,actionId,undoOf:l.actionId,speak:l.addedQuantity&&line?`방금 담은 ${josa(talk.name(line),'을','를')} 뺐어요.`:'방금 바꾼 것을 되돌렸어요.'}}
  /* 묻는 중에 다른 것을 더 시켰으면, 그것도 들었다고 말하고 다시 묻는다 */
  case 'ASK':{open=null;const a=talk.ask(r.askItem,r.askGroup,r.held);return {next:'ASK',...base,...a,...(r.kept?{speak:`네, 그것도 같이 할게요. ${a.speak}`}:{}),questionId:question('ASK'),...then}}
  case 'OFFER':open=null;return {next:'OFFER',...base,...talk.offer(r),questionId:question('OFFER',{reason:r.reason}),...then};
  /* 묻는 중이면 그 물음을 그대로 둔다. 값을 물어본 메뉴를 그 자리에서 담으면 고르던 것이 없어지므로 담기 단추는 빼고 보인다 */
  default:{const v=talk.side(r,heard);if(open&&v.addable)v.addable=null;const mine=r.next!=='TELL'?null:r.topic==='WHICH'&&r.op?question('WHICH',{op:r.op,lineIds:r.lineIds,held:[]}):v.addable&&ASKS.has(r.topic)?question('ABOUT',{held:[v.addable],topic:r.topic,steps:[],then:[]}):null;
   return {...base,...v,...(mine?{questionId:mine}:{}),...(mine&&r.topic==='WHICH'?{lineIds:r.lineIds}:{}),...(r.next==='TELL'?then:{})}}
 }
}
/* 물어본 일의 자세한 내용(고른 것, 개수)은 decide 가 주지 않으므로 할 일 목록에서 이어 붙인다 */
function withAsks(r,ops){const asks=ops.filter(o=>o.op==='ASK'&&(o.itemId||!o.name));for(const t of [r,...(r.then||[])])if(t.next==='TELL'&&ASKS.has(t.topic)&&!t.ask)t.ask=asks.shift();return r}
function withAlternative(r,ops,seed){if(r.reason==='NOT_SOLD'){const names=ops.filter(o=>!o.itemId&&o.name).map(o=>V.plain(o.name));r.alternative=seed.alternatives.find(a=>a.itemId===r.offerItem&&names.some(n=>a.names.some(k=>n.includes(V.plain(k)))))||seed.alternatives.find(a=>a.itemId===r.offerItem)}return r}

function finish(x,r,ops,s){
 const all=withAlternative(withAsks(r,ops),ops,s.seed);all.itemOf=id=>s.cart.lines.find(l=>l.lineId===id).itemId;
 return present(x,checkStock(all,s),s);
}

/** 방금 뺀 줄. “콜라가 아니라 사이다요”로 고쳐 말하면 도로 담는다 */
const droppedBy=(x,last)=>{const a=last&&x.db.actions[last.actionId];return a?a.before.lines.flatMap(l=>{const n=l.quantity-(a.after.lines.find(n=>n.lineId===l.lineId)?.quantity??0);return n>0?[{itemId:l.itemId,options:l.options,quantity:n}]:[]}):[]};

export const voiceHandlers={
 resolveVoice(x,{body}){
  const session=activeSession(x,body.sessionId),cart=x.db.carts[session.cartId];if(cart.cartId!==body.cartId)fail('INVALID_REQUEST',{errors:[{field:'cartId',code:'INVALID_REQUEST',message:'이 세션의 장바구니가 아니에요'}]});
  if(!x.capabilities(session.storeId).voice)fail('VOICE_UNAVAILABLE');
  if(!body.text)fail('INVALID_REQUEST',{errors:[{field:'text',code:'INVALID_REQUEST',message:'더미는 받아 적은 글만 받아요'}]});
  const env=talkFor(x,session,cart),q=body.pending&&x.db.questions[body.pending.questionId],pending=q&&!q.answered&&q.sessionId===session.sessionId&&q.cartRevision===cart.revision?q:null;
  const ctx={seed:env.seed,hints:x.env.hints,text:body.text,cart:cartOf(cart),lastChange:body.lastChange,pending,screen:body.screen,similar:body.similar,focus:body.focus,dropped:droppedBy(x,body.lastChange)};
  const ops=V.followOps(ctx)||V.quickOps(ctx)||V.mendOps(body.ops||interpret(V.told(pending)?{...ctx,pending:null}:ctx),ctx),r=V.resolve(ops,ctx);
  if(ops.some(o=>o.op==='ANSWER')&&pending&&r.next!=='RETRY')q.answered=true;
  const open=pending&&!q.answered&&!V.told(q)?q:null;
  return [200,finish(x,r,ops,{...env,session,cart,from:body,open,heard:r.next==='RETRY'?body.text:tidy(body.text)})];
 },
 answerVoiceQuestion(x,{params,body}){
  const q=x.db.questions[params.questionId],s=q&&x.db.sessions[q.sessionId];if(!s||s.deviceId!==x.who.id)fail('NOT_FOUND');
  const session=activeSession(x,q.sessionId),cart=x.db.carts[session.cartId],env={...talkFor(x,session,cart),session,cart,from:q,heard:q.heard};
  if(q.answered||q.cartRevision!==cart.revision)return [200,present(x,{next:'RETRY',reason:'STALE_QUESTION'},env)];
  if(body.optionId!=null&&!(q.lineIds||q.optionIds).includes(body.optionId)||body.optionId==null&&(body.accepted==null||q.kind==='ASK'&&body.accepted))fail('INVALID_REQUEST',{errors:[{field:q.kind==='ASK'?'optionId':'accepted',code:'INVALID_REQUEST',message:'물음에 맞는 답이 아니에요'}]});
  const ops=[q.kind==='WHICH'&&body.optionId!=null?{op:'ANSWER',questionId:q.questionId,accepted:true,lineIds:[body.optionId],choices:[],said:''}:{op:'ANSWER',questionId:q.questionId,accepted:body.optionId!=null?null:body.accepted,choices:body.optionId!=null?[{groupId:q.groupId,optionIds:[body.optionId],said:''}]:[],said:''}];
  q.answered=true;return [200,finish(x,V.decide(ops,{seed:env.seed,cart:cartOf(cart),pending:q,screen:'MENU'}),ops,env)];
 },
};
