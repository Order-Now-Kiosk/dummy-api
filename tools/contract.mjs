/* contracts/ 의 파일을 엔진이 쓰는 모양으로 읽는다. 파일을 읽는 일은 여기에만 있다 */
import fs from 'node:fs';
import {parse} from 'yaml';
import {STORES} from '../src/engine/stores.mjs';

const file=name=>new URL('../contracts/'+name,import.meta.url),json=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
const NOTES=new Set(['description','example','examples','title','summary']);
/** 설명과 예시를 뺀 계약. 다리의 크기를 줄인다. 메뉴판 같은 자료에도 title 이 있으므로 ops 와 schemas 에만 쓴다 */
const bare=(v,inProps)=>Array.isArray(v)?v.map(x=>bare(x)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>inProps||!NOTES.has(k)).map(([k,x])=>[k,bare(x,k==='properties')])):v;
const used=(v,schemas,seen=new Set())=>{if(v&&typeof v==='object')for(const [k,x] of Object.entries(v))if(k==='$ref'){const n=x.split('/').pop();if(schemas[n]&&!seen.has(n)){seen.add(n);used(schemas[n],schemas,seen)}}else used(x,schemas,seen);return seen};

export function loadOpenapi(){return parse(fs.readFileSync(file('openapi.yaml'),'utf8'))}

export function loadContract({slim=false}={}){
 const api=loadOpenapi(),{schemas,parameters}=api.components;
 const ops=Object.entries(api.paths).flatMap(([path,methods])=>Object.entries(methods).map(([method,o])=>{
  const content=Object.entries(o.requestBody?.content||{});
  return {id:o.operationId,method:method.toUpperCase(),path,roles:o['x-roles'],errors:o['x-errors'],
   params:(o.parameters||[]).map(p=>p.$ref?parameters[p.$ref.split('/').pop()]:p).map(p=>({name:p.name,in:p.in,required:!!p.required,schema:p.schema})),
   body:content.length?{required:!!o.requestBody.required,types:Object.fromEntries(content.map(([t,c])=>[t,c.schema]))}:null,
   responses:Object.fromEntries(Object.entries(o.responses).filter(([s])=>s!=='default').map(([s,r])=>[s,Object.values(r.content||{})[0]?.schema||null]))}}));
 const parts={states:json('states.json').machines,errors:Object.fromEntries(json('errors.json').errors.map(e=>[e.code,{http:e.http,screen:e.screen}])),hints:json('voice-hints.json'),seeds:Object.fromEntries(STORES.map(s=>[s.storeId,json(`seed/${s.storeId}.json`)]))};
 if(!slim)return {ops,schemas,...parts};
 for(const o of ops)delete o.responses;
 const need=used(ops,schemas),states=Object.fromEntries(Object.entries(parts.states).filter(([k])=>k!=='kioskScreen').map(([k,m])=>[k,{transitions:m.transitions.map(({from,event,to})=>({from,event,to}))}]));
 /* phrases 는 받아 적을 때의 힌트다. 더미는 글로 받는다 */
 const {about,phrases,...hints}=parts.hints;
 return {ops:bare(ops),schemas:bare(Object.fromEntries([...need].map(n=>[n,schemas[n]])),true),...parts,states,hints};
}
