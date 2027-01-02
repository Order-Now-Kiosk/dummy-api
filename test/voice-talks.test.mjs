/* 말로 주문의 이어 말하기 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {talk} from './lib/talk.mjs';
import {loadContract} from '../tools/contract.mjs';
import {held,seen,turned} from './voice-talks.mjs';

for(const [name,talks] of [['고치면서 본 대화',seen],['고치기 전에 지어 둔 대화',held]])test(`이어 말하기: ${name} ${talks.length}개`,async t=>{
 let ok=0;
 await Promise.all(talks.map(async([store,says,want,note])=>{
  const {end,last,log}=await talk(store,says),good=want.split('|').includes(end)&&(!/^값/.test(note)||last.next==='TELL'&&JSON.stringify(last).includes('값')||last.next==='TELL'&&/원/.test(last.speak));
  if(good)ok++;else t.diagnostic(`${store} 기대 {${want}} ${note}\n  ${log.join('\n  ')}`);
 }));
 t.diagnostic(`맞음 ${ok}/${talks.length}`);assert.equal(ok,talks.length);
});
test('아니라고 한 것을 담거나, 지나가는 말에 움직이지 않는다',async()=>{
 const got=await Promise.all(turned.map(async([store,says])=>{const {end,last}=await talk(store,says);return [says.join(' / '),end,last.next]}));
 assert.deepEqual(got,turned.map(([,says,want,next])=>[says.join(' / '),want,next]));
});
test('규칙에 없는 세는 말도 그 매장의 메뉴판에 있으면 개수로 안다',async()=>{
 const contract=loadContract(),seed=contract.seeds.korean,like=seed.items.find(i=>i.itemId==='mandu');assert.doesNotMatch(JSON.stringify(contract.hints.units??contract.hints),/꼬치/);
 seed.items.push({...like,itemId:'skewer',name:'대파 닭구이',easyName:'대파 닭구이',aliases:['닭구이'],unit:'꼬치',groupIds:[]});seed.categories.find(c=>c.itemIds.includes('mandu')).itemIds.push('skewer');
 for(const [want,...says] of [['skewer x3','닭구이 세 꼬치 주세요'],['sik x1; skewer x5','대파 닭구이 다섯 꼬치랑 식혜 하나 주세요'],['skewer x3','대파 닭구이 하나 주세요','두 꼬치 더 주세요'],['skewer x4','대파 닭구이 하나 주세요','네 꼬치로 바꿔 주세요']])assert.equal((await talk('korean',says,{contract})).end,want,says.join(' / '));
});
test('직원을 부르는 말과 부르지 말라는 말을 가려듣는다. 직원을 메뉴 이름으로 알지 않는다',async()=>{
 const next=async says=>Promise.all(says.map(async t=>{const {last}=await talk('coffee',[t]);return [t,last.next,/못 찾았어요/.test(last.title??'')]}));
 const call=['직원 불러 주세요','직원 불러 주실 수 있나요?','직원 있어요?','점원 좀 오라고 해 주세요','직원분 좀 불러도 될까요?','직원분 안 계신가요?'],leave=['직원 안 불러도 돼요','직원분은 안 오셔도 돼요','직원 부르지 마세요'];
 assert.deepEqual(await next(call),call.map(t=>[t,'STAFF',false]));assert.deepEqual(await next(leave),leave.map(t=>[t,'RETRY',false]));
});
test('메뉴와 함께 물어본 것에는, 메뉴를 그만둬도 답한다. 담은 것이 없으면 결제로 가지 않는다',async()=>{
 const left=async(...says)=>{const {end,last}=await talk('coffee',says);return [end,last.topic,(last.then||[]).map(t=>t.title??t.screen)]},ask='아메리카노 하나 주고 ';
 for(const no of ['>안 담기','안 담을래요','모두 취소해 주세요'])assert.deepEqual(await left(ask+'화장실 어디예요?',no),['','KEPT',['화장실']],no);
 assert.deepEqual(await left(ask+'와플은 얼마예요?','안 담을래요'),['','KEPT',['크림 와플 값이에요']]);
 assert.deepEqual(await left(ask+'결제할게요','안 담을래요'),['','KEPT',[]]);assert.deepEqual(await left('쿠키 하나 주세요',ask+'결제할게요','안 담을래요'),['cookie x1','KEPT',['REVIEW']]);
});
