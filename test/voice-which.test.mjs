/* 두 메뉴가 같은 이름을 함께 쓸 때. 샘플 커피집의 케이크 둘과, 지어낸 메뉴로 본다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../contracts/voice.mjs';
import {loadContract} from '../tools/contract.mjs';
import {key,talk} from './lib/talk.mjs';

/** 호두 파이와 사과 파이는 모두 ‘파이’, 민트 에이드와 자두 에이드는 모두 ‘에이드’라고도 부른다 */
function made(){
 const contract=loadContract(),seed=contract.seeds.coffee,like=id=>seed.items.find(i=>i.itemId===id);
 const add=(base,itemId,name,easyName,aliases,unit,priceWon,groupIds)=>seed.items.push({...like(base),itemId,name,easyName,aliases,unit,priceWon,groupIds,note:null,tag:null});
 add('cookie','walnut','호두 파이','호두 파이',['파이'],'조각',4800,[]);add('cookie','apple','애플 파이','사과 파이',['파이'],'조각',4300,[]);
 add('latte','mint','민트 에이드','박하 음료',['에이드'],'잔',5200,['temp','size']);add('latte','plum','자두 에이드','자두 음료',['에이드'],'잔',5300,['temp','size']);
 seed.categories.find(c=>c.itemIds.includes('cookie')).itemIds.push('walnut','apple','mint','plum');return contract;
}
const all=async(talks,more)=>{const bad=[];await Promise.all(talks.map(async([want,...says])=>{const {end,log}=await talk('coffee',says,{contract:made(),...more});if(end!==want)bad.push(`기대 {${want}}\n  ${log.join('\n  ')}`)}));assert.deepEqual(bad,[])};

test('샘플 커피집의 ‘케이크’는 두 가지라 어느 것인지 묻는다. 이름을 다 말하면 묻지 않는다',async()=>{
 const {end,last}=await talk('coffee',['쿠키 두 개하고 케이크 한 조각 주세요']);
 assert.equal(end,'');assert.deepEqual([last.topic,last.items,last.also],['WHICH_ITEM',['cakeb','cakec'],['초코 쿠키']]);
 assert.equal((await talk('coffee',['쿠키 두 개하고 케이크 한 조각 주세요','초코로 주세요'])).end,'cakec x1; cookie x2');
 for(const [t,want] of [['초코 케이크 한 조각 주세요','cakec x1'],['생크림 케이크 한 조각 주세요','cakeb x1'],['딸기케이크 한 조각 주세요','cakeb x1']])assert.equal((await talk('coffee',[t])).end,want,t);
});
test('이름만 듣고 하나를 고르지 않는다. 사진과 값을 보일 메뉴를 주고 묻는다',async()=>{
 const {end,last}=await talk('coffee',['파이 두 조각 주세요'],{contract:made()});
 assert.equal(end,'');assert.equal(last.topic,'WHICH_ITEM');assert.deepEqual(last.items,['walnut','apple']);assert.match(last.questionId,/^qst_/);
 assert.equal(last.title,'어떤 메뉴로 드릴까요?');assert.equal(last.text,'‘파이’라고 부르는 메뉴가 두 가지예요. 이름을 말씀하시거나 눌러 주세요.');
 assert.equal(last.speak,'어떤 메뉴로 드릴까요? 호두 파이, 사과 파이가 있어요.');
 assert.equal((await talk('coffee',['호두 파이 하나 주세요'],{contract:made()})).end,'walnut x1');
});
test('말로 골라도 눌러서 골라도 처음에 말한 개수대로 담는다',()=>all([
 ['apple x2','파이 두 조각 주세요','사과요'],['apple x2','파이 두 조각 주세요','>apple'],['walnut x2','파이 두 조각 주세요','호두 파이로 부탁드려요'],['walnut x2','파이 두 조각 주세요','저는 호두로 할게요'],
 ['apple x3','파이 주세요','사과 파이 세 조각 주세요'],['walnut x3','파이 두 조각 주세요','세 조각 주세요','호두요'],['walnut x2','파이 두 조각 주세요','사과 말고 호두요'],
 ['apple x2; walnut x2','파이 두 조각 주세요','둘 다 주세요'],['apple x1; walnut x1','파이 주세요','하나씩 주세요'],['apple x1; walnut x2','파이 주세요','사과 하나 호두 두 개요'],
]));
test('안 담겠다고 하면 묻던 것만 그만둔다',()=>all([
 ...['아니요','안 담을래요','필요 없어요','빼 주세요','파이는 됐어요','>안 담기'].flatMap(no=>[['','파이 하나 주세요',no],['cookie x1','쿠키 하나하고 파이 하나 주세요',no],['cookie x2','쿠키 두 개 주세요','파이 하나 주세요',no]]),
]));
test('함께 말한 것, 앞에서 묻던 것, 담아 둔 것을 잃거나 바꾸지 않는다',()=>all([
 ['apple x1; cookie x1','쿠키 하나하고 파이 하나 주세요','사과요'],['apple x1; cookie x1','파이 하나 주세요','쿠키도 하나 주세요','사과요'],['cookie x1','파이 하나 주세요','파이 말고 쿠키 하나 주세요'],
 ['ame size=l,temp=ice x1; apple x1','아메리카노 하나 주세요','파이도 하나 주세요','사과요','차가운 거 큰 컵이요'],['ame size=l,temp=ice x1','아메리카노 하나 주세요','파이도 하나 주세요','>안 담기','차가운 거 큰 컵이요'],
 ['cookie x2','쿠키 두 개 주세요','파이 하나 주세요','하나 더 주세요'],['ame size=l,temp=ice x1','아메리카노 차가운 거 큰 거 하나 주세요','에이드 하나 주세요','따뜻하게 해 주세요'],
 ['ame size=l,temp=ice x1; plum size=l,temp=hot x1','아메리카노 차가운 거 큰 거 하나 주세요','에이드 하나 주세요','따뜻한 자두 에이드로 주세요','큰 컵이요'],
 ['apple x1','쿠키 하나 주세요','쿠키를 파이로 바꿔 주세요','사과요'],['cookie x1','쿠키 하나 주세요','쿠키를 파이로 바꿔 주세요','아니요'],
 ['apple x1','파이 하나 주세요','아메리카노 얼마예요?','>닫기','사과요'],['apple x1','파이 하나 주세요','아메리카노 얼마예요?','사과요'],['','사과 파이 하나 주세요','파이 빼 주세요'],
]));
test('다른 것을 더 시키면 들었다고 말하고 다시 묻는다',async()=>{
 const {last}=await talk('coffee',['파이 하나 주세요','쿠키도 하나 주세요'],{contract:made()});
 assert.equal(last.topic,'WHICH_ITEM');assert.match(last.speak,/^네, 그것도 같이 할게요\. 어떤 메뉴로 드릴까요\?/);
});
test('함께 들고 있는 메뉴를 창에 적는다. 이름이 겹쳐 다음에 물을 것은 손님이 부른 이름으로 적는다',async()=>{
 for(const [want,...says] of [
  [['초코 쿠키'],'쿠키 하나하고 파이 하나 주세요'],[['초코 쿠키'],'파이 하나 주세요','쿠키도 하나 주세요'],[['아메리카노'],'아메리카노 하나 주세요','파이도 하나 주세요'],[['에이드'],'파이 하나하고 에이드 하나 주세요'],[['사과 파이'],'파이 하나하고 에이드 하나 주세요','사과요'],
  [undefined,'파이 하나 주세요'],[undefined,'쿠키 하나 주세요','쿠키를 파이로 바꿔 주세요'],[undefined,'카페모카 하나 주세요','파이도 하나 주세요'],
 ]){const {last}=await talk('coffee',says,{contract:made()});assert.equal(last.topic,'WHICH_ITEM',says.join(' / '));assert.deepEqual(last.also,want,says.join(' / '))}
});
test('묻는 중에 추천을 물으면, 눌러서는 못 담으므로 이름을 말해 달라고 한다',async()=>{
 const over=(await talk('coffee',['파이 하나 주세요','추천해 주세요'],{contract:made()})).last,alone=(await talk('coffee',['추천해 주세요'])).last;
 assert.equal(over.topic,'RECOMMEND');assert.equal(over.text,'담고 싶은 메뉴는 이름을 말씀해 주세요.');assert.equal(alone.text,'어떤 걸로 드릴까요?');
});
test('값만 물으면 메뉴마다 값을 알려 준다. 고르는 물음이 아니다',async()=>{
 const one=(await talk('coffee',['파이 얼마예요?'],{contract:made()})).last;
 assert.equal(one.topic,'WHICH_ITEM');assert.equal(one.questionId,undefined);assert.equal(one.text,'호두 파이 4,800원 · 사과 파이 4,300원');assert.equal(one.speak,'호두 파이는 4,800원, 사과 파이는 4,300원이에요.');
 const ade=(await talk('coffee',['에이드 얼마예요?'],{contract:made()})).last;assert.equal(ade.text,'박하 음료 5,200원부터 · 자두 음료 5,300원부터');
 const both=(await talk('coffee',['쿠키 하나 주고 파이는 얼마예요?'],{contract:made()})).last;
 assert.equal(both.next,'ADD');assert.match(both.then[0].text,/호두 파이 4,800원 · 사과 파이 4,300원/);
});
test('다 팔린 메뉴는 담지 않는다. 모두 팔렸으면 묻지 않는다',async()=>{
 const picked=await talk('coffee',['파이 하나 주세요','사과요'],{contract:made(),sold:['apple']});assert.equal(picked.end,'');assert.equal(picked.last.topic,'SOLD_OUT');
 const none=await talk('coffee',['파이 하나 주세요'],{contract:made(),sold:['apple','walnut']});assert.equal(none.last.topic,'SOLD_OUT');assert.equal(none.last.questionId,undefined);
});
test('누른 답은 묻는 메뉴이거나 ‘안 담을래요’여야 한다. 지나간 물음에는 담지 않는다',async()=>{
 const {world}=await import('./lib/world.mjs'),w=world({contract:made()}),me=await w.device(),s=await me.call('POST','/v1/sessions',{storeId:'coffee',channel:'KIOSK'}),q=(await me.say(s,'파이 하나 주세요')).questionId,to=`/v1/voice/questions/${q}/answer`;
 await me.fails('INVALID_REQUEST','POST',to,{accepted:true});await me.fails('INVALID_REQUEST','POST',to,{optionId:'cookie'});
 assert.equal((await me.call('POST',to,{optionId:'apple'})).next,'ADD');const late=await me.call('POST',to,{optionId:'walnut'});assert.equal(late.next,'RETRY');assert.equal(late.reason,'STALE_QUESTION');
});

/* 나눠 하는 말 */
const {seeds,hints}=loadContract(),said=(groupId,id,said)=>({groupId,optionIds:[id],said});
const some=(lineId,choices,words)=>({op:'CHANGE',lineId,itemId:null,applyTo:1,quantity:null,choices,without:[],unsupported:[],said:words}),order=(itemId,name,quantity,choices,words)=>({op:'ADD',itemId,name,quantity,choices,unsupported:[],said:words});
const plan=(text,ops)=>V.resolve(ops,{seed:seeds.coffee,hints,text,cart:[],screen:'MENU'});
test('“한 잔은 큰 거 한 잔은 중간 거”처럼 나눠 말하면 나눈 만큼 담는다',async()=>{
 assert.equal((await talk('coffee',['바닐라 라떼 아이스 한 잔은 큰 거 한 잔은 중간 거요'])).end,'van size=l,temp=ice x1; van size=m,temp=ice x1');
 const text='녹차 뜨거운 거 한 잔은 큰 거 한 잔은 중간 거요',parts=[some('new_1',[said('size','l','큰 거')],'한 잔은 큰 거'),some('new_1',[said('size','m','중간 거')],'한 잔은 중간 거요')],hot=[said('temp','hot','뜨거운 거')];
 assert.equal(key(seeds.coffee,plan(text,[order('gt','녹차',null,hot,'녹차 뜨거운 거'),...parts]).cart),'gt size=l,temp=hot x1; gt size=m,temp=hot x1');
 assert.equal(plan(text,[order('gt','녹차',1,hot,text),...parts]).next,'RETRY');
});
test('메뉴 둘을 저마다 나눠 말해도 뒤의 말이 앞 메뉴에 가지 않는다',()=>{
 const big=[said('temp','hot','뜨거운 거'),said('size','l','큰 거')],text='카푸치노 뜨거운 거 큰 거 두 잔 하나는 샷 추가 녹차 라떼 뜨거운 거 큰 거 두 잔 하나는 중간 거로 주세요';
 const r=plan(text,[order('cap','카푸치노',2,big,'카푸치노 뜨거운 거 큰 거 두 잔'),some('new_1',[said('extra','shot','샷 추가')],'하나는 샷 추가'),order('green','녹차 라떼',2,big,'녹차 라떼 뜨거운 거 큰 거 두 잔'),some('new_2',[said('size','m','중간 거')],'하나는 중간 거로 주세요')]);
 assert.equal(key(seeds.coffee,r.cart),'cap extra=shot,size=l,temp=hot x1; cap size=l,temp=hot x1; green size=l,temp=hot x1; green size=m,temp=hot x1');
});
