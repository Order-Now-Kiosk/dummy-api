/* 더미의 매장 세 곳. 메뉴와 배치는 contracts/seed 에 있다. 위치는 지어낸 것이다 */
export const STORES=[
 {storeId:'coffee',address:'서울 중구 세종대로 1길 10',lat:37.5665,lng:126.978,code:'11111111'},
 {storeId:'burger',address:'서울 중구 세종대로 1길 12',lat:37.5671,lng:126.9786,code:'22222222'},
 {storeId:'korean',address:'서울 중구 세종대로 1길 14',lat:37.5678,lng:126.9792,code:'33333333'},
];
export const DEMO={smsCode:'123456',staffPin:'000000',ownerPhone:'01000000000'};

export const CAPABILITIES={voice:true,handoff:true,camera:true,newLayout:true,preorder:false,appPayment:true,cash:true};
/** 밤에 시험해도 막히지 않게 늘 열려 있다. 여닫는 시각이 같으면 하루 내내다 */
export const HOURS=Object.fromEntries(['mon','tue','wed','thu','fri','sat','sun'].map(d=>[d,[['00:00','00:00']]]));
export const TIMERS={idleSec:120,idleWarnSec:20,cardWaitSec:60,cardHelpSec:20,resultWaitSec:30,doneSec:7,doneUntakenSec:20,doneReadAloudSec:45,cardLeftRemindSec:4,cardLeftStaffSec:15,handoffSec:60};
export const MIN_APP_VERSION='1.0.0';

/* 규약 4절. 사람이 할 일을 더미가 대신 하는 데 걸리는 시간 */
export const CONTROL={autopilot:true,acceptMs:1200,readyMs:20000,pickupMs:180000,claimHelpMs:4000,doneHelpMs:12000,cashMs:8000,handoffPayMs:12000};

/** 안내 파일 ordernow.json (규약 2절) */
export const guide=(transport,crossDevice)=>({api:'ordernow',version:'1.0.0',dummy:true,transport,bridge:'bridge.html',crossDevice,demo:{registrationCodes:Object.fromEntries(STORES.map(s=>[s.storeId,s.code])),...DEMO}});
