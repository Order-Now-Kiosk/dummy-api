/* 다리는 줄인 계약으로 돈다. 줄이면서 답이 달라지면 안 된다 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createEngine} from '../src/engine/index.mjs';
import {loadContract} from '../tools/contract.mjs';

const full=loadContract(),slim=loadContract({slim:true});

test('줄인 계약에도 메뉴판, 배치, 오류 문구가 그대로 있다',()=>{
 for(const k of ['seeds','errors'])assert.deepEqual(slim[k],full[k],k);
 const {about,hintBoost,...hints}=full.hints;assert.deepEqual(slim.hints,hints);
});
test('줄인 계약의 스키마에 칸 이름이 그대로 있다',()=>{
 for(const [n,s] of Object.entries(slim.schemas))assert.deepEqual(Object.keys(s.properties||{}),Object.keys(full.schemas[n].properties||{}),n);
});
test('세 매장의 메뉴판을 줄이지 않은 엔진과 똑같이 답한다',async()=>{
 const ask=async(contract,storeId)=>{
  const e=createEngine({contract,base:'https://dummy.example/'}),headers=extra=>({'x-client':'ios/1.0.0','idempotency-key':crypto.randomUUID(),...extra});
  const get=async path=>{const r=await e.handle({method:'GET',path,headers:headers({authorization}),body:null});assert.equal(r.status,200,path);return r.body};
  let authorization;const g=await e.handle({method:'POST',path:'/v1/auth/guest',headers:headers(),body:{installationId:'ins_'+'0'.repeat(26),platform:'IOS'}});authorization='Bearer '+g.body.accessToken;
  return get(`/v1/stores/${storeId}/catalog`)};
 for(const id of Object.keys(full.seeds))assert.deepEqual(await ask(slim,id),await ask(full,id),id);
});
