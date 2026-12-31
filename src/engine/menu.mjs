/* 메뉴판, 배치, 품절 읽기와 품절 바꾸기 */
import {fail} from './core.mjs';
import {iso} from './util.mjs';

export const stockView=s=>({targetKey:s.targetKey,soldOut:s.soldOut,until:iso(s.until)});
export const soldOutList=(x,storeId)=>x.stock(storeId).filter(s=>s.soldOut).map(stockView);
/** 사진 주소는 부르는 쪽에서 바로 열리게 절대 주소로 바꾼다 */
export function catalogView(x,storeId,catalog){
 const {layout,photos,...menu}=catalog,at=u=>/^https?:/.test(u)?u:x.base+u;
 return {...menu,photos:photos.map(p=>({...p,url400:at(p.url400),url1200:at(p.url1200)})),stock:soldOutList(x,storeId)};
}
function targetExists(x,storeId,key){const c=x.catalog(storeId),[kind,a,b]=key.split(':');return kind==='item'?c.items.some(i=>i.itemId===a):c.groups.find(g=>g.groupId===a)?.options.some(o=>o.optionId===b)}
/** 품절을 켜고 끈다. 이어진 선택지(콜라 → 세트 음료)도 같이 바꾸고 하나씩 알린다 */
export function setStockNow(x,storeId,targetKey,soldOut,until){
 const s=x.store(storeId),links=(x.catalog(storeId).stockLinks||[]).find(l=>'item:'+l.itemId===targetKey)?.targetKeys||[],end=soldOut?until===undefined?x.businessDayEnd(storeId):until:null;
 for(const key of [targetKey,...links]){s.stock[key]={targetKey:key,soldOut,until:end};x.emit(storeId,'stock.changed',key,null,['kiosk','staff','app'],stockView(s.stock[key]))}
 return stockView(s.stock[targetKey]);
}
export const menuHandlers={
 getCatalog(x,{params,query}){const c=x.catalog(params.storeId,query.version);if(!c)fail('NOT_FOUND');x.headers.etag=`"${c.catalogVersion}"`;return [200,catalogView(x,params.storeId,c)]},
 getLayout(x,{params,query}){const l=x.layout(params.storeId,query.version);if(!l)fail('NOT_FOUND');x.headers.etag=`"${l.layoutVersion}"`;return [200,l]},
 getStock(x,{params}){return [200,{stock:soldOutList(x,params.storeId)}]},
 setStock(x,{params,body}){
  if(!/^(item:[a-z0-9_-]+|option:[a-z0-9_-]+:[a-z0-9_-]+)$/.test(params.targetKey))fail('INVALID_REQUEST',{errors:[{field:'targetKey',code:'INVALID_REQUEST',message:'item:… 또는 option:…:…'}]});
  if(!targetExists(x,params.storeId,params.targetKey))fail('NOT_FOUND');
  const until=body.until===undefined?undefined:body.until&&Date.parse(body.until);return [200,setStockNow(x,params.storeId,params.targetKey,body.soldOut,until)];
 },
};
