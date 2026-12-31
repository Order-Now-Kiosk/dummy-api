/* 지금 새 주문을 받는지는 여기서만 정한다. 매장 멈춤 → 쉬는 날 → 영업시간 → 이 키오스크 멈춤 순서로 보고, 먼저 맞는 것이 까닭이다 */
import {fail} from './core.mjs';
import {iso,stable,dayOf,dayStart,dateOf} from './util.mjs';

const WEEK=['thu','fri','sat','sun','mon','tue','wed'],MIN=60e3;
/** 가장 멀리 있을 수 있는 다음 영업일. 일주일에 하루만 여는데 그날이 60번 모두 쉬는 날일 때 */
const FAR=61*7+1;
const minutes=hhmm=>{const [h,m]=hhmm.split(':');return h*60+ +m};
const shut=(s,day)=>s.closedDates.includes(dateOf(day));
/** 그날 문을 여는 시간들 [여는 때, 닫는 때]. 닫는 시각이 더 이르거나 같으면 다음 날 그 시각까지다. 쉬는 날에는 문을 열지 않는다 */
const shifts=(s,day)=>shut(s,day)?[]:(s.hours[WEEK[day%7]]||[]).map(([a,b])=>{const from=minutes(a),to=minutes(b);return [dayStart(day)+from*MIN,dayStart(day)+(to>from?to:to+1440)*MIN]});

function nextOpen(s,ms){
 for(let day=dayOf(ms),end=day+FAR;day<=end;day++){const at=shifts(s,day).map(([from])=>from).filter(t=>t>ms);if(at.length)return Math.min(...at)}
 return null;
}
function decide(s,device,ms){
 const no=(reason,at=null)=>({open:false,reason,nextOpenAt:iso(at)}),day=dayOf(ms);
 if(s.paused)return no('STORE_PAUSED');
 if(shut(s,day))return no('CLOSED_DATE',nextOpen(s,ms));
 if(![day-1,day].some(d=>shifts(s,d).some(([from,to])=>from<=ms&&ms<to)))return no('OUT_OF_HOURS',nextOpen(s,ms));
 return device?.paused?no('DEVICE_PAUSED'):{open:true,reason:null,nextOpenAt:null};
}
/** 저장할 영업시간과 쉬는 날. 지난 날짜는 뺀다. 셈할 수 없는 값은 받지 않는다 */
export function cleanTimes(x,{hours,closedDates}){
 const errors=[],no=(field,message)=>errors.push({field,code:'INVALID_REQUEST',message}),time=/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
 for(const [day,list] of Object.entries(hours)){if(!WEEK.includes(day))no('hours.'+day,'요일은 mon 부터 sun 까지예요');list.forEach((pair,i)=>{if(!pair.every(t=>time.test(t))||pair[0]==='24:00')no(`hours.${day}[${i}]`,'시각은 08:00 처럼 적어요')})}
 closedDates.forEach((d,i)=>{const ms=Date.parse(d);if(Number.isNaN(ms)||dateOf(dayOf(ms))!==d)no(`closedDates[${i}]`,'없는 날짜예요')});
 if(errors.length)fail('INVALID_REQUEST',{errors:errors.slice(0,20)});
 const today=dateOf(dayOf(x.now));return {hours,closedDates:closedDates.filter(d=>d>=today)};
}

/** 매장이 받는지. device 를 주면 그 기기가 받는지 */
export const accepting=(x,storeId,device=null)=>decide(x.store(storeId).settings,device,x.now);

/** 가만히 두어도 매장의 값이 바뀌는 다음 때. 없으면 null */
export function nextChange(s,ms){
 const value=t=>stable(decide(s,null,t)),now=value(ms),today=dayOf(ms),at=[nextOpen(s,ms)];
 for(let day=today-1;day<today+8;day++)at.push(...shifts(s,day).flat());
 for(const date of s.closedDates){const day=dayOf(Date.parse(date));at.push(dayStart(day),dayStart(day+1))}
 return at.filter(t=>t>ms).sort((a,b)=>a-b).find(t=>value(t)!==now)??null;
}

const told=(x,s)=>Object.values(x.db.devices).filter(d=>d.storeId===s.storeId&&d.kind!=='DISPLAY'&&!d.revokedAt),values=(x,s,ms)=>new Map(told(x,s).map(d=>[d,stable(decide(s.settings,d,ms))]));
/** 전과 값이 달라진 기기에만 제 값을 보내고, 다음에 바뀔 때를 적어 둔다 */
function tell(x,s,before){
 for(const [d,was] of before){const now=accepting(x,s.storeId,d);if(stable(now)!==was)x.emit(s.storeId,'accepting.changed',d.deviceId,null,[(d.kind==='KIOSK'?'kiosk:':'staff:')+d.deviceId],now)}
 s.acceptingAt=nextChange(s.settings,x.now);
}
/** 매장 설정이나 기기를 바꾸는 일은 이것으로 감싼다 */
export function tellAfter(x,storeId,change){const s=x.store(storeId),before=values(x,s,x.now);change();tell(x,s,before)}
/** 여는 때나 닫는 때가 됐다 */
export const timeCame=(x,s)=>tell(x,s,values(x,s,x.now-1));
