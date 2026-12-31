/* 매니저와 편집기. 계약 모양에 맞는 단순한 구현이다. 고친 것은 편집본에만 있다가 공개하면 새 버전이 된다 */
import {fail,clone} from './core.mjs';
import {cleanTimes,tellAfter} from './accepting.mjs';
import {stable} from './util.mjs';

const problem=(field,code,message)=>({field,code,message});
const invalid=errors=>fail('INVALID_REQUEST',{errors});
/** If-Match 는 읽었을 때의 버전. 새로 만들 때는 0 */
function match(headers,revision){if(Number(headers['if-match'].replace(/^W\/|"/g,''))!==revision)fail('DRAFT_CHANGED',{currentRevision:revision})}
const onlyItem=(list,id)=>list.find(i=>i.itemId===id&&i.active);

/* ── 배치 ── */
const light=hex=>{const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};
const readable=hex=>1.05/(light(hex)+.05)>=4.5;
function layoutProblems(layout,items){
 const out=[],ids=new Set(),shows=(field,b)=>{if(!onlyItem(items,b.itemId))out.push(problem(field+'.itemId','NOT_FOUND','메뉴판에 없는 메뉴예요'));if(!readable(b.bg))out.push(problem(field+'.bg','LAYOUT_INVALID','흰 글자가 잘 안 보이는 색이에요'))};
 if(!readable(layout.color))out.push(problem('color','LAYOUT_INVALID','흰 글자가 잘 안 보이는 색이에요'));
 shows('poster',layout.poster);
 layout.blocks.forEach((b,i)=>{if(ids.has(b.id))out.push(problem(`blocks[${i}].id`,'LAYOUT_INVALID','같은 번호가 있어요'));ids.add(b.id);if(b.type==='banner')shows(`blocks[${i}]`,b)});
 if(layout.blocks.filter(b=>b.type==='menu').length!==1)out.push(problem('blocks','PROTECTED_AREA','메뉴 자리는 꼭 하나 있어야 해요'));
 return out;
}
function draftLayout(x,storeId){const s=x.store(storeId);return s.layoutDraft||{draftRevision:1,baseLayoutVersion:s.layouts[0].layoutVersion,layout:clone(x.layout(storeId)),updatedAt:s.layouts[0].publishedAt,updatedByName:null}}
const layoutDraftView=(x,storeId)=>{const {restoredFrom,...d}=draftLayout(x,storeId);return {storeId,...d,updatedAt:x.at(d.updatedAt),problems:layoutProblems(d.layout,x.catalog(storeId).items)}};
function writeLayout(x,storeId,layout){const s=x.store(storeId);s.layoutDraft={draftRevision:draftLayout(x,storeId).draftRevision+1,baseLayoutVersion:s.layouts[0].layoutVersion,layout,updatedAt:x.now,updatedByName:x.staffName(storeId)}}

/* ── 메뉴판 편집본 ── */
const byKey=(list,id)=>Object.fromEntries(list.map(v=>[v[id],{revision:1,value:clone(v)}]));
function readDraft(x,storeId){const s=x.store(storeId),c=x.catalog(storeId);return s.catalogDraft||{categories:{revision:1,value:clone(c.categories)},groups:byKey(c.groups,'groupId'),items:byKey(c.items,'itemId'),alternatives:{revision:1,value:clone(c.alternatives)},names:{}}}
const editDraft=(x,storeId)=>x.store(storeId).catalogDraft=readDraft(x,storeId);
const values=o=>Object.values(o).map(e=>e.value),EMPTY={revision:0};
function catalogProblems(d){
 const out=[],items=values(d.items),groups=values(d.groups),groupIds=new Set(groups.map(g=>g.groupId)),seen={};
 for(const i of items){
  for(const g of i.groupIds)if(!groupIds.has(g))out.push(problem(`items.${i.itemId}.groupIds`,'NOT_FOUND',`없는 선택 묶음이에요 (${g})`));
  if(i.active){if(seen[i.easyName])out.push(problem(`items.${i.itemId}.easyName`,'LABEL_CONFLICT',`‘${i.easyName}’가 다른 메뉴와 같아요`));seen[i.easyName]=true}}
 for(const g of groups){if(g.defaultOptionId&&!g.options.some(o=>o.optionId===g.defaultOptionId))out.push(problem(`groups.${g.groupId}.defaultOptionId`,'NOT_FOUND','없는 선택지예요'));if(g.min>g.max)out.push(problem(`groups.${g.groupId}.min`,'INVALID_REQUEST','max 보다 커요'))}
 d.categories.value.forEach((c,n)=>c.itemIds.forEach(id=>{if(!d.items[id])out.push(problem(`categories[${n}].itemIds`,'NOT_FOUND',`없는 메뉴예요 (${id})`))}));
 d.alternatives.value.forEach((a,n)=>{if(!onlyItem(items,a.itemId))out.push(problem(`alternatives[${n}].itemId`,'NOT_FOUND','메뉴판에 없는 메뉴예요'))});
 return out;
}
const contents=d=>stable([d.categories.value,values(d.groups),values(d.items),d.alternatives.value]);
function save(x,storeId,headers,find,value){const d=editDraft(x,storeId),e=find(d);match(headers,(e||EMPTY).revision);return {d,revision:(e||EMPTY).revision+1,value}}

/* ── 쉬운 이름. item:latte, category:latte, option:size:l ── */
function labelTarget(d,key){
 const [kind,a,b]=key.split(':'),entry=kind==='item'?d.items[a]:kind==='category'?d.categories:kind==='option'?d.groups[a]:null;
 const value=kind==='item'?entry?.value:kind==='category'?entry.value.find(c=>c.categoryId===a):entry?.value.options.find(o=>o.optionId===b);
 return value?{kind,entry,value,near:kind==='item'?values(d.items).filter(i=>i.active):kind==='category'?d.categories.value:entry.value.options}:null;
}
const labelKeys=d=>[...Object.keys(d.items).map(k=>'item:'+k),...d.categories.value.map(c=>'category:'+c.categoryId),...values(d.groups).flatMap(g=>g.options.map(o=>`option:${g.groupId}:${o.optionId}`))];
function labelView(d,key){
 const {kind,entry,value,near}=labelTarget(d,key),n=d.names[key]||{},id=v=>kind==='item'?'item:'+v.itemId:kind==='category'?'category:'+v.categoryId:`option:${key.split(':')[1]}:${v.optionId}`,label=n.blank?null:value.easyName,clash=label===null?[]:near.filter(v=>v!==value&&v.easyName===label).map(id);
 return {sourceKey:key,sourceName:value.name,label,aliases:value.aliases||[],proposedLabel:n.proposed??null,origin:n.proposed?'AI':'MANUAL',reviewStatus:clash.length?'CONFLICT':n.blank?'NEEDS_REVIEW':'APPROVED',conflictsWith:clash,revision:entry.revision};
}

/* ── CSV ── */
function parseCsv(text){
 const rows=[[]];let cell='',quoted=false;const next=()=>{rows.at(-1).push(cell.trim());cell=''};
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++}else if(c==='"')quoted=false;else cell+=c}else if(c==='"')quoted=true;else if(c===',')next();else if(c==='\n'){next();rows.push([])}else if(c!=='\r')cell+=c}
 next();return rows.filter(r=>r.some(Boolean));
}
const NEW_ITEM={aliases:[],serving:null,note:null,tag:null,hideQuantity:false,maxQuantity:20,photoId:null,photoWhen:[],groupIds:[],facts:{hot:null,rice:null,coffee:null},active:true};

/* ── 사진 ── */
const PHOTO_MS=1500,UPLOAD_MS=10*60e3;
function photoView(x,p){
 const ready=p.finishedAt&&x.now-p.finishedAt>=PHOTO_MS,at=u=>/^https?:/.test(u)?u:x.base+u,shown=ready&&x.catalog(p.storeId).photos[0];
 return {photoId:p.photoId,status:ready?'READY':p.finishedAt?'PROCESSING':'UPLOADING',url400:ready?at(shown.url400):null,url1200:ready?at(shown.url1200):null,cupHeightMm:p.cupHeightMm,rejectReason:null};
}
const photoOf=(x,id)=>{const p=x.db.photos[id];if(!p||!x.who.can('MANAGER',p.storeId))fail('NOT_FOUND');return p};

export const managerHandlers={
 getLayoutDraft:(x,{params})=>[200,layoutDraftView(x,params.storeId)],
 saveLayoutDraft(x,{params,body,headers}){match(headers,draftLayout(x,params.storeId).draftRevision);writeLayout(x,params.storeId,body.layout);return [200,layoutDraftView(x,params.storeId)]},
 publishLayout(x,{params,body}){
  const {storeId}=params,s=x.store(storeId),d=draftLayout(x,storeId),version=s.layouts[0].layoutVersion;
  if(body.expectedLayoutVersion!==version)fail('LAYOUT_CHANGED');
  if(body.draftRevision!==d.draftRevision)fail('DRAFT_CHANGED',{currentRevision:d.draftRevision});
  if(body.catalogVersion!==s.catalogVersion)fail('MENU_CHANGED');
  const errors=layoutProblems(d.layout,x.catalog(storeId).items),guarded=errors.find(e=>e.code==='PROTECTED_AREA');if(errors.length)fail(guarded?'PROTECTED_AREA':'LAYOUT_INVALID',{errors});
  const layoutVersion=version+1;s.layouts.unshift({layoutVersion,publishedAt:x.now,publishedByName:x.staffName(storeId),restoredFrom:d.restoredFrom??null,layout:{...d.layout,layoutVersion}});
  s.layoutDraft={...d,restoredFrom:null,baseLayoutVersion:layoutVersion,layout:{...d.layout,layoutVersion}};
  x.emit(storeId,'layout.published','layout',layoutVersion,['kiosk'],{layoutVersion});return [201,{layoutVersion,publishedAt:x.at()}];
 },
 listLayouts:(x,{params})=>[200,{layouts:x.store(params.storeId).layouts.map((l,i)=>({layoutVersion:l.layoutVersion,publishedAt:x.at(l.publishedAt),publishedByName:l.publishedByName,restoredFrom:l.restoredFrom,current:i===0}))}],
 restoreLayout(x,{params,headers}){
  const {storeId,layoutVersion}=params,old=x.layout(storeId,layoutVersion);if(!old)fail('NOT_FOUND');
  match(headers,draftLayout(x,storeId).draftRevision);writeLayout(x,storeId,clone(old));x.store(storeId).layoutDraft.restoredFrom=layoutVersion;return [200,layoutDraftView(x,storeId)];
 },

 getCatalogDraft(x,{params}){const {storeId}=params,d=readDraft(x,storeId),c=x.catalog(storeId);return [200,{publishedVersion:c.catalogVersion,changed:contents(d)!==stable([c.categories,c.groups,c.items,c.alternatives]),categories:d.categories,groups:Object.values(d.groups),items:Object.values(d.items),alternatives:d.alternatives,problems:catalogProblems(d)}]},
 saveAlternatives(x,{params,body,headers}){const {d,revision}=save(x,params.storeId,headers,d=>d.alternatives);d.alternatives={revision,value:body.alternatives};return [200,{revision}]},
 saveCategories(x,{params,body,headers}){const {d,revision}=save(x,params.storeId,headers,d=>d.categories);d.categories={revision,value:body.categories};return [200,{revision}]},
 saveItem(x,{params,body,headers}){
  if(body.itemId!==params.itemId)invalid([problem('itemId','INVALID_REQUEST','주소와 달라요')]);
  const {d,revision}=save(x,params.storeId,headers,d=>d.items[params.itemId]);d.items[params.itemId]={revision,value:body};delete d.names['item:'+params.itemId];return [200,{item:body,revision}];
 },
 saveOptionGroup(x,{params,body,headers}){
  if(body.groupId!==params.groupId)invalid([problem('groupId','INVALID_REQUEST','주소와 달라요')]);
  const {d,revision}=save(x,params.storeId,headers,d=>d.groups[params.groupId]);d.groups[params.groupId]={revision,value:body};return [200,{revision}];
 },
 importItems(x,{params,query,body}){
  const {storeId}=params,d=readDraft(x,storeId),[head,...rows]=parseCsv(body),problems=[],plan=[],need=['itemId','name','priceWon'].filter(k=>!head?.includes(k));
  if(need.length)invalid(need.map(k=>problem(k,'INVALID_REQUEST','첫 줄에 이 칸이 없어요')));
  rows.forEach((r,i)=>{
   const v=Object.fromEntries(head.map((k,n)=>[k,r[n]??''])),line=i+2,bad=(field,message)=>problems.push({line,field,message}),groupIds=v.groupIds?v.groupIds.split('|'):[];let ok=problems.length;
   if(!/^[a-z0-9_-]+$/.test(v.itemId))bad('itemId','영어 소문자와 숫자로 적어 주세요');if(!v.name)bad('name','이름이 비었어요');if(!/^\d+$/.test(v.priceWon))bad('priceWon','숫자만 적어 주세요');
   for(const g of groupIds)if(!d.groups[g])bad('groupIds',`없는 선택 묶음이에요 (${g})`);if(v.category&&!d.categories.value.some(c=>c.categoryId===v.category))bad('category','없는 음식 종류예요');
   if(ok===problems.length)plan.push({v,groupIds})});
  let added=0,changed=0;const target=query.dryRun||problems.length?clone(d):editDraft(x,storeId);
  for(const {v,groupIds} of plan){
   const e=target.items[v.itemId],was=e?.value,value={...NEW_ITEM,...was,itemId:v.itemId,name:v.name,easyName:v.easyName||was?.easyName||v.name,priceWon:Number(v.priceWon),unit:v.unit||was?.unit||'개',groupIds:'groupIds' in v?groupIds:was?.groupIds||[]};
   if(!e)added++;else if(stable(was)!==stable(value))changed++;else continue;target.items[v.itemId]={revision:(e?.revision||0)+1,value};
   const c=target.categories.value.find(c=>c.categoryId===v.category);if(c&&!c.itemIds.includes(v.itemId)){c.itemIds.push(v.itemId);target.categories.revision++}}
  return [200,{added,changed,problems}];
 },
 publishCatalog(x,{params,body}){
  const {storeId}=params,s=x.store(storeId),old=x.catalog(storeId),d=readDraft(x,storeId);if(body.expectedCatalogVersion!==s.catalogVersion)fail('LAYOUT_CHANGED');
  const errors=catalogProblems(d),clash=errors.filter(e=>e.code==='LABEL_CONFLICT');if(clash.length)fail('LABEL_CONFLICT',{errors:clash});if(errors.length)invalid(errors);
  const items=values(d.items),gone=layoutProblems(x.layout(storeId),items).filter(e=>e.code==='NOT_FOUND');if(gone.length)fail('LAYOUT_INVALID',{errors:gone});
  const catalogVersion=s.catalogVersion+1;s.catalogs[catalogVersion]={...old,catalogVersion,categories:d.categories.value,groups:values(d.groups),items,alternatives:d.alternatives.value};
  if(!s.catalogs[s.catalogVersion])s.catalogs[s.catalogVersion]=old;s.catalogVersion=catalogVersion;
  const inUse=new Set(Object.values(x.db.carts).map(c=>c.catalogVersion));for(const v of Object.keys(s.catalogs))if(Number(v)<catalogVersion-1&&!inUse.has(Number(v)))delete s.catalogs[v];
  x.emit(storeId,'catalog.published','catalog',catalogVersion,['kiosk','staff','app'],{catalogVersion});return [201,{catalogVersion,publishedAt:x.at()}];
 },
 listEasyNames(x,{params}){const d=readDraft(x,params.storeId);return [200,{labels:labelKeys(d).map(k=>labelView(d,k))}]},
 saveEasyName(x,{params,body,headers}){
  const d=editDraft(x,params.storeId),key=params.targetKey,t=labelTarget(d,key);if(!t)fail('NOT_FOUND');match(headers,t.entry.revision);
  const clash=body.label!==null&&t.near.filter(v=>v!==t.value&&v.easyName===body.label);if(clash?.length)fail('LABEL_CONFLICT',{errors:clash.map(v=>problem('label','LABEL_CONFLICT',`‘${v.name}’와 이름이 같아요`))});
  t.value.easyName=body.label??t.value.name;if(body.aliases&&t.kind!=='category')t.value.aliases=body.aliases;d.names[key]={blank:body.label===null};t.entry.revision++;return [200,labelView(d,key)];
 },
 /* 더미는 이름을 지어내지 않는다. 처음 메뉴판에 있던 쉬운 이름을 초안으로 내고, 그것도 없으면 비워 둔다 */
 suggestEasyNames(x,{params,body}){
  const d=editDraft(x,params.storeId),seed=x.env.seeds[params.storeId],first={categories:{value:seed.categories},groups:byKey(seed.groups,'groupId'),items:byKey(seed.items,'itemId')};
  const keys=labelKeys(d).filter(k=>d.names[k]?.blank&&(!body.sourceKeys||body.sourceKeys.includes(k)));for(const k of keys)d.names[k].proposed=labelTarget(first,k)?.value.easyName??null;return [200,{labels:keys.map(k=>labelView(d,k))}];
 },

 startPhotoUpload(x,{params,body}){const photoId=x.id('pho'),p=x.db.photos[photoId]={photoId,storeId:params.storeId,cupHeightMm:body.cupHeightMm??null,finishedAt:null,expiresAt:x.now+UPLOAD_MS};return [201,{photo:photoView(x,p),uploadUrl:`${x.base}__dummy/uploads/${photoId}`,expiresAt:x.at(p.expiresAt)}]},
 finishPhotoUpload(x,{params}){const p=photoOf(x,params.photoId);p.finishedAt??=x.now;return [202,photoView(x,p)]},
 getPhoto:(x,{params})=>[200,photoView(x,photoOf(x,params.photoId))],

 getSettings:(x,{params})=>[200,x.store(params.storeId).settings],
 saveSettings(x,{params,body,headers}){
  const s=x.store(params.storeId),before=stable(s.settings.flags);match(headers,s.settings.revision);
  const times=cleanTimes(x,body);tellAfter(x,params.storeId,()=>{s.settings={...body,...times,revision:s.settings.revision+1}});
  if(stable(body.flags)!==before){const c=x.capabilities(params.storeId);x.emit(params.storeId,'flags.changed','flags',null,['kiosk','staff'],{voice:c.voice,handoff:c.handoff,camera:c.camera,newLayout:c.newLayout})}
  return [200,s.settings];
 },
};
