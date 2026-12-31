/* 계약(openapi.yaml)이 쓰는 만큼만 하는 JSON Schema 검사. 틀린 곳을 [{field, code, message}] 로 준다 */
const kind=v=>v===null?'null':Array.isArray(v)?'array':Number.isInteger(v)?'integer':typeof v;
const join=(at,k)=>at?`${at}.${k}`:k;
const compiled=new Map(),regex=p=>compiled.get(p)||compiled.set(p,new RegExp(p,'u')).get(p);
export const deref=(s,schemas)=>s.$ref?schemas[s.$ref.split('/').pop()]:s;

export function check(schema,v,schemas,at=''){
 const s=deref(schema,schemas),out=[],k=kind(v),no=message=>out.push({field:at,code:'INVALID_REQUEST',message});
 if(s.type){const t=[].concat(s.type);if(!t.includes(k)&&!(k==='integer'&&t.includes('number'))){no(`${t.join('/')} 여야 하는데 ${k}`);return out}}
 if('const' in s&&s.const!==v)no(`${JSON.stringify(s.const)} 여야 해요`);
 if(s.enum&&!s.enum.includes(v))no(`${JSON.stringify(v)} 는 정한 값이 아니에요`);
 if(k==='string'){
  if(s.minLength>v.length)no(`${s.minLength}자보다 짧아요`);
  if(s.maxLength<[...v].length)no(`${s.maxLength}자를 넘어요`);
  if(s.pattern&&!regex(s.pattern).test(v))no(`모양이 달라요 (${s.pattern})`);
  if(s.format==='date-time'&&!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v))no('UTC 시각이 아니에요');
  if(s.format==='date'&&!/^\d{4}-\d\d-\d\d$/.test(v))no('날짜가 아니에요');
 }
 if(k==='integer'||k==='number'){if(v<s.minimum)no(`${s.minimum} 보다 작아요`);if(v>s.maximum)no(`${s.maximum} 보다 커요`)}
 if(k==='array'){
  if(v.length<s.minItems)no(`${s.minItems}개보다 적어요`);
  if(v.length>s.maxItems)no(`${s.maxItems}개보다 많아요`);
  if(s.uniqueItems&&new Set(v.map(x=>JSON.stringify(x))).size<v.length)no('같은 것이 두 번 있어요');
  if(s.items)v.forEach((x,i)=>out.push(...check(s.items,x,schemas,`${at}[${i}]`)));
 }
 if(k==='object'){
  for(const r of s.required||[])if(!(r in v))out.push({field:join(at,r),code:'INVALID_REQUEST',message:'빠졌어요'});
  for(const p in v){const d=s.properties?.[p];
   if(d)out.push(...check(d,v[p],schemas,join(at,p)));
   else if(s.additionalProperties===false)out.push({field:join(at,p),code:'INVALID_REQUEST',message:'계약에 없는 칸이에요'});
   else if(typeof s.additionalProperties==='object')out.push(...check(s.additionalProperties,v[p],schemas,join(at,p)))}
 }
 for(const a of s.allOf||[])out.push(...check(a,v,schemas,at));
 for(const w of ['oneOf','anyOf'])if(s[w]){
  const tag=s.discriminator?.propertyName||(w==='anyOf'?'op':''),pick=tag&&s[w].find(x=>{const p=deref(x,schemas).properties?.[tag];return p&&(p.const??p.enum?.[0])===v?.[tag]});
  if(pick)out.push(...check(pick,v,schemas,at));
  else{const r=s[w].map(x=>check(x,v,schemas,at)),ok=r.filter(x=>!x.length).length;if(!ok)out.push(...r.sort((a,b)=>a.length-b.length)[0]);else if(w==='oneOf'&&ok>1)no('둘 이상에 맞아요')}
 }
 return out;
}

/** 주소 줄의 글을 계약의 자료형으로 */
export function coerce(schema,text,schemas){const t=[].concat(deref(schema,schemas).type);
 if((t.includes('integer')||t.includes('number'))&&/^-?\d+(\.\d+)?$/.test(text))return Number(text);
 if(t.includes('boolean')&&/^(true|false)$/.test(text))return text==='true';
 return text}
