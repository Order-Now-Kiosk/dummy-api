# 더미 서버 규약

이 문서는 **더미에만 있는 것**을 적습니다. API 자체는 `contracts/openapi.yaml`이 원본이고, 더미도 실제 서버도 그것을 따릅니다. 여기 적힌 것은 전부 없어도 앱이 돌아가야 합니다.

기본 주소: `https://order-now-kiosk.github.io/dummy-api`

## 1. 왜 따로 규약이 있나

github.io는 파일만 내려 줍니다. `POST`는 405로 거절하고 WebSocket도 없습니다. 그래서 더미 서버의 상태가 바뀌는 부분은 **부르는 쪽 브라우저 안에서** 돕니다. 키오스크는 숨긴 `iframe`에, 안드로이드 앱은 숨긴 `WebView`에 `bridge.html`을 띄우고 메시지로 요청합니다. 같은 코드를 Node로 띄우면(`npm start`, 8787) 진짜 HTTP와 WebSocket이 됩니다.

앱은 주소 하나만 압니다. 그 주소가 어느 쪽인지는 아래 안내 파일로 스스로 알아냅니다. **주소만 실제 서버로 바꾸면 끝나야 합니다.**

## 2. 안내 파일

`GET {base}/ordernow.json` (머리글을 붙이지 않는다. 붙이면 사전 요청이 나가고 github.io가 거절한다)

```json
{
  "api": "ordernow",
  "version": "1.0.0",
  "dummy": true,
  "transport": "browser",
  "bridge": "bridge.html",
  "crossDevice": false,
  "demo": {
    "registrationCodes": {"coffee": "11111111", "burger": "22222222", "korean": "33333333"},
    "smsCode": "123456",
    "staffPin": "000000",
    "ownerPhone": "01000000000"
  }
}
```

| 값 | 뜻 |
|---|---|
| 파일이 없다(404), JSON이 아니다 | 실제 서버. 보통의 HTTP + WebSocket으로 붙는다 |
| `transport: "http"` | 보통의 HTTP + WebSocket (Node로 띄운 더미) |
| `transport: "browser"` | `{base}/{bridge}`를 띄우고 3절의 메시지로 붙는다 |
| `crossDevice: false` | 기기마다 상태가 따로다. 다른 기기의 일을 서로 모른다. 5·6절을 쓴다 |
| `crossDevice: true` | 기기끼리 같은 상태를 본다. 5·6절이 필요 없다 |
| `demo` | 더미일 때만 있다. 키오스크는 이 등록 번호로 스스로 등록한다. 없으면 등록 화면을 띄운다 |

- 등록 번호는 닫히지 않는다. 몇 대든 같은 번호로 등록하고, 같은 공개키로 다시 등록하면 같은 기기로 돌아온다. 이름은 “1번 키오스크”, 단말기는 `t1`처럼 차례로 붙는다.
- 문자는 보내지 않는다. 어느 전화번호든 `smsCode`로 들어간다. `ownerPhone`으로 들어가면 세 매장의 점주다. `staffPin`은 모든 직원의 비밀번호다.

안내 파일을 **못 읽은 것**(인터넷 끊김, 5xx)은 “없다”가 아닙니다. 다시 시도합니다.

## 3. 메시지 다리

모든 메시지는 JSON 하나이고 `ordernow: 1`을 답니다.

```text
다리 → 앱   {ordernow:1, kind:"ready", version:"1.0.0"}
앱 → 다리   {ordernow:1, id, kind:"request", method, path, headers, body}
다리 → 앱   {ordernow:1, id, kind:"response", status, headers, body}
앱 → 다리   {ordernow:1, id, kind:"open", path, protocols}        id 가 소켓의 이름이다
다리 → 앱   {ordernow:1, id, kind:"opened", protocol}
다리 → 앱   {ordernow:1, id, kind:"message", data}                data 는 글(string)
앱 → 다리   {ordernow:1, id, kind:"send", data}
양쪽        {ordernow:1, id, kind:"close", code, reason}
다리 → 앱   {ordernow:1, id, kind:"closed", code, reason}
```

- `path`는 `/v1/...`부터 물음표 뒤까지. `headers`의 이름은 소문자. `body`는 JSON 값이거나 `null`.
- 다리가 `ready`를 보내기 전에 온 요청도 버리지 않고 뒤에 답한다. 앱은 `ready`를 놓쳤을 때를 위해 `{ordernow:1,kind:"hello"}`를 보낼 수 있고, 다리는 `ready`로 답한다.
- iframe: `postMessage`. 다리는 `event.source === window.parent`인 것만 받고 `event.origin`으로 답한다. 앱은 `event.origin`이 `base`의 origin이고 `event.source`가 그 iframe일 때만 받는다.
- 안드로이드: 다리 → 앱은 `window.OrderNowHost.postMessage(json)`, 앱 → 다리는 `window.ordernowBridge.receive(json)`. json은 글이다. 화면이 켜질 때 `OrderNowHost`가 이미 있어야 한다.
- 답은 순서대로 오지 않을 수 있다. `id`로 짝짓는다. 10초 동안 답이 없으면 앱은 끊긴 것으로 본다.
- iframe에서는 메시지를 객체로, 안드로이드에서는 JSON 글로 주고받는다.
- 소켓이 닫히는 번호: 토큰이 끝나면 `4401 UNAUTHENTICATED`, 기기를 끊으면 `4403 DEVICE_REVOKED`. 열지 못하면 `opened` 없이 `closed 1006`과 까닭이 온다. Node로 띄운 더미는 이때 업그레이드를 HTTP 401·403·404로 거절한다.
- 사진 주소는 `https://…`로 시작하는 절대 주소다. 앱은 앞에 아무것도 붙이지 않는다.

상태는 그 브라우저의 `localStorage`(막혀 있으면 메모리)에 남는다. 같은 브라우저의 탭끼리는 같은 상태를 본다.

## 4. 스스로 움직이는 직원

실제 매장에서 사람이 하는 일을 더미는 시간이 지나면 스스로 한다. 시각을 적어 두고 견주므로 앱이 잠들었다 깨도 맞다.

| 일 | 기본 |
|---|---|
| 결제된 주문 받기(번호가 나온다) | 1.2초 |
| 다 만들었다고 알리기(`READY`) | 받은 뒤 20초 |
| 건네주기(`PICKED_UP`) | 나온 뒤 180초 |
| 직원 부르기에 답하기 | 4초, 끝내기 12초 |
| 현금 받기 | 8초 |
| 휴대폰에서 넘긴 주문을 키오스크에서 결제하기(5절) | 12초 |

시간을 바꿀 수 없는 것도 있다.

| 일 | 더미가 하는 것 |
|---|---|
| 앱 카드 등록 | 3초 뒤 저절로 끝난다. `registrationUrl`은 안내만 있는 쪽이다. **첫 카드는 승인, 두 번째 카드는 늘 거절**이라 거절 화면도 볼 수 있다 |
| 앱 카드 결제, 앱 카드 환불 | 1.5초, 2초 뒤 결과가 나온다 |
| 가까운 매장 | 어디서 부르든 30m, 160m, 290m에 있는 것으로 친다. 진짜로 시청 둘레 2km 안이면 셈한 거리 |
| 사진 올리기 | 받기만 하고 남기지 않는다. `READY`가 되면 그 매장의 첫 사진이 대신 보인다 |
| 쉬운 이름 제안 | 처음 메뉴판에 있던 쉬운 이름을 낸다. 없으면 비운다 |
| 말로 주문 | `ops`가 있으면 그것으로, `null`이면 글을 규칙으로 읽는다. 음성 파일은 받지 않는다(`INVALID_REQUEST`) |

바꾸거나 끌 때 (더미에만 있는 주소, `Idempotency-Key`와 토큰이 필요 없다):

```text
GET  /__dummy/state                       지금 상태 요약
GET  /__dummy/control                     지금 설정
PUT  /__dummy/control                     {"autopilot":true,"acceptMs":1200,"readyMs":20000,"pickupMs":180000,"claimHelpMs":4000,"doneHelpMs":12000,"cashMs":8000,"handoffPayMs":12000}
POST /__dummy/orders/{orderId}/advance    다음 상태로
PUT  /__dummy/stock/{storeId}/{targetKey} {"soldOut":true}
PUT  /__dummy/stores/{storeId}            {"open":false}, {"capabilities":{"voice":false,"handoffWays":["QR"]}} 처럼 매장 설정 바꾸기
PUT  /__dummy/devices/{deviceId}          {"paused":true} 키오스크 한 대만 멈추기
POST /__dummy/handoffs/claimed            {"code":"22자"} 키오스크가 읽은 것으로 하기 (crossDevice:false, 앱이 부른다)
POST /__dummy/fail                        {"operationId":"changeCart","code":"SOLD_OUT","times":1} 다음 번 요청을 일부러 실패시키기
PUT  /__dummy/uploads/{photoId}           startPhotoUpload 의 uploadUrl. 사진을 보내는 곳
POST /__dummy/reset                       처음으로
```

- 매장은 **처음에 하루 내내 열려 있다.** 밤에 시험해도 막히지 않는다. 닫아 보려면 아래처럼 보낸다. 여러 개를 함께 보내도 된다.

  | 보내는 것 | `accepting.reason` | 되돌리기 |
  |---|---|---|
  | `stores/{storeId}` `{"open":false}` | `STORE_PAUSED` (매장 멈춤) | `{"open":true}` |
  | `stores/{storeId}` `{"closedDates":["2027-01-01"]}` | 그날이면 `CLOSED_DATE` | `{"closedDates":[]}` |
  | `stores/{storeId}` `{"hours":{"mon":[["08:00","22:00"]]}}` | 그 시간이 아니면 `OUT_OF_HOURS`. 적지 않은 요일은 쉰다. 시각은 `00:00`부터 `23:59`까지이고, 자정에 닫으면 `00:00`, 하루 내내면 `["00:00","00:00"]`이다 | `{"hours":null}` 이면 늘 연다 |
  | `devices/{deviceId}` `{"paused":true}` | `DEVICE_PAUSED` | `{"paused":false}` |

  바뀌면 곧바로 `accepting.changed`가 간다. 여는 때와 닫는 때에는 그 시각에 간다. `{"open":true}`는 멈춤만 푼다. 쉬는 날이거나 영업시간이 아니면 그대로 닫혀 있다. 답의 `accepting`에서 지금 값을 본다.
- 날짜와 시각은 한국 시각이다. 닫는 시각이 여는 시각보다 이르거나 같으면 다음 날까지 연다(`["18:00","02:00"]`). 쉬는 날은 그 날짜 0시부터 24시까지이고, 그날 저녁에 열어 다음 날 새벽까지 하는 영업도 쉰다.
- 예전에 저장된 상태에 없는 칸은 읽을 때 채운다. 상태를 지우지 않아도 된다.
- `handoffWays`는 키오스크가 `heartbeat`로 알린 `nfc`·`qr`에서 셈한다. 멈춘 키오스크는 세지 않고, 모두 멈췄으면 빈 목록이다. 위처럼 적으면 그 값으로 두고, `null`을 적으면 다시 셈한다.
- `/__dummy/fail`로 낸 오류는 기억하지 않는다. 같은 `Idempotency-Key`로 다시 보내면 된다.
- `reset` 뒤에는 기기를 모르게 된다. 토큰 요청에 `DEVICE_REVOKED`가 오므로 앱은 끊긴 기기처럼 다시 등록하면 된다.

## 5. 기기가 다를 때의 인계 (`crossDevice: false`)

휴대폰과 키오스크가 서로 다른 더미를 쓰면 휴대폰이 받은 QR코드를 키오스크의 더미가 모른다. 그래서 더미의 QR코드 22자는 **그 자체에 담은 메뉴를 눌러 담는다**. 앱과 키오스크는 이것을 모른다. 실제 서버의 일회용 번호와 똑같이 뜻 없는 22자로 다룬다.

- 모양은 계약대로 `ON1/{지점}/{22자}`, 22자는 `^[A-Za-z0-9_-]{22}$`.
- 담는 것: 판 번호, 검사값, 메뉴판 버전, 만든 때, 매장·포장, 글자 크기, 번호 힌트, 줄마다 메뉴와 선택과 수량.
- `claimHandoffCode`를 받은 더미는 자기 것이면 그대로, 모르는 것이면 풀어서 장바구니를 만든다. 만든 지 60초(시계 차이 60초까지 봐줌)가 지났거나 이미 받은 것이면 `HANDOFF_EXPIRED`.
- 만든 때는 9시간 6분마다 처음으로 돌아가는 시계로 적는다. 몇 바퀴째인지는 자리가 모자라 적지 않고, 검사값을 셈할 때 넣는다. 그래서 지난 바퀴에 만든 코드는 장바구니가 아무리 커도 풀리지 않는다(버거 여섯 줄이 꽉 찬 코드 300개를 10년치 바퀴에 하나씩 대 보니 300만 번 가운데 0번 풀렸다). 다리의 판이 다르면 서로 풀지 못하므로 두 기기를 함께 새로 고친다.
- **남는 한계**: 한 번만 쓰는 것은 받은 더미만 안다. 같은 QR코드를 만든 지 2분 안에 **다른 키오스크**에 대면 거기서도 열린다. 실제 서버에서는 한 번뿐이다.
- 번호 힌트로 양쪽이 같은 번호(600~663)를 낸다.
- 22자에 다 안 들어가는 큰 장바구니는 넘길 수 없다. 네 줄까지는 무엇을 몇 개 담든 들어간다. 추가 선택이 없으면 세 개씩 여섯 줄도 들어간다. 그 밖에는 추가 선택과 수량에 따라 다르다. 아무 선택이나 1~3개씩 고르면 다섯 줄은 모두, 여섯 줄은 카페 92%, 버거 46%, 한식 100%가 들어갔다. 수량까지 20개 안에서 아무렇게나 고르면 다섯 줄도 카페 61%, 버거 22%만 들어갔다. `createHandoffCode`의 답 머리글에 `x-dummy-note: too-large`가 붙고, 키오스크에서는 만료된 QR코드로 보인다. 실제 서버에는 없는 제한이다.
- 휴대폰의 더미는 키오스크가 읽었는지 알 길이 없다. 앱이 `POST /__dummy/handoffs/claimed`를 코드를 받은 지 60초 안에 부르면 `handoff.changed(CLAIMED)`를 내고(지나면 `HANDOFF_EXPIRED`, 이미 부른 코드면 같은 인계를 다시 준다), 그 뒤는 시간에 따라 결제 12초, 받기, 완성으로 간다. 앱은 `dummy:true`이고 `crossDevice:false`일 때만 넘기기 화면에 “더미 서버: 키오스크가 읽었으면 눌러 주세요” 단추를 보인다. NFC로 넘겼으면 6절의 답이 그 신호다.

진짜로 두 기기가 같은 상태를 보게 하려면 한 컴퓨터에서 `npm start`로 띄우고 두 기기의 주소를 그 컴퓨터로 바꾼다.

## 6. NFC (`crossDevice: false`일 때 더하는 것)

계약: 키오스크가 **내용이 바뀌는 태그**(NDEF Type 4)이고 휴대폰이 `enableReaderMode`로 읽는다. 태그에는 `https://{앱 도메인}/k/{deviceId}?c={22자}`가 있고, 앱이 `createHandoff`를 부르면 서버가 키오스크에 `handoff.pending`을 보낸다. 실제 서버와 `crossDevice: true`에서는 이것만 쓴다.

| 선택 | APDU | 답 |
|---|---|---|
| NDEF 앱 | `00 A4 04 00 07 D2760000850101 00` | `9000` |
| CC 파일 E103 | `00 A4 00 0C 02 E103` 다음 `00 B0 00 00 0F` | 15바이트 + `9000` |
| NDEF 파일 E104 | `00 A4 00 0C 02 E104` 다음 `00 B0 …` | 길이 2바이트 + NDEF URI 레코드 |

`crossDevice: false`면 `handoff.pending`이 갈 길이 없으므로 휴대폰이 자기 QR코드의 글을 같은 접촉에서 밀어 넣는다.

| 선택 | APDU | 답 |
|---|---|---|
| 더미 앱 AID `F04F5244455231` | `00 A4 04 00 07 F04F5244455231 00` | `9000`. 실제 서버를 쓰는 키오스크는 이 AID에 `6A82` |
| 글 넣기 | `80 D0 00 00 Lc <UTF-8 “ON1/지점/22자”>` | 받으면 `9000`, 지금 못 받으면 `6985`, 모양이 다르면 `6A80` |

키오스크는 받은 글을 `qr.scanned`와 똑같이 다룬다. 휴대폰은 `9000`을 받으면 5절의 `claimed`를 부른다.

## 7. 요청을 보낼 때

실제 서버와 똑같이 한다. 더미라고 빼먹지 않는다: `Authorization: Bearer`, `X-Client`, `Idempotency-Key`(담기는 `actionId`), 필요한 곳의 `If-Match`. 더미는 이것들을 실제처럼 검사하고 계약의 오류로 답한다.

- 끊긴 기기에는 `x-errors`에 `DEVICE_REVOKED`가 있는 요청만 그렇게 답한다. 나머지는 `UNAUTHENTICATED`이고, 토큰을 다시 달라고 하면 `DEVICE_REVOKED`가 온다.
- 기기 서명은 ES256이고 메시지는 `{deviceId}.{signedAt}.{nonce}`다. 서명은 `r`과 `s`를 이은 64바이트를 base64url로 적는다. 안드로이드의 `Signature`는 DER을 주므로 바꿔서 보낸다.
- 소켓의 `protocols`는 `["ordernow.v1", "bearer.{토큰}"]`.
- `reportPaymentResult`의 `maskedPan`은 **가린 번호만** 받는다. 앞 여섯 자리와 뒤 네 자리까지만 보이고, 그 사이는 `*`(또는 `x` `X` `●` `•`) 네 개 이상이다. 붙임표와 빈칸은 세지 않는다. `1234-56**-****-7890`, `****-****-****-7890`은 되고 `1234-5678-****-7890`은 안 된다. 번호를 모르면 `null`이거나 뺀다. 빈 글도 안 된다.
- 가린 모양이 아니면 `INVALID_REQUEST`(`errors[0].field`가 `maskedPan`)이고 어디에도 남기지 않는다. 결제는 그대로이므로 가려서 같은 `Idempotency-Key`로 다시 보내면 된다.
- `reportPaymentResult`의 `terminalId`는 결제를 시작한 단말기와 같아야 한다. `startPayment`에 `terminalId`를 안 적었으면 그 기기에 등록된 단말기이고, 등록된 것도 없으면 처음 보고한 단말기다. 다른 단말기의 결과에는 200으로 답하지만 결제는 그대로다. 그것이 승인이면 매니저가 볼 충돌로 적는다. 종류는 `DUPLICATE_TX`, `LATE_APPROVAL`, `TERMINAL_MISMATCH`, `AMOUNT_MISMATCH` 순서로 보고 먼저 맞는 것이다. 충돌의 `terminalId`는 승인한 단말기다.
- `refreshTokens`의 답을 못 받았으면 같은 `refreshToken`으로 다시 보낸다. 처음 쓴 지 60초 안이고 새로 준 것을 아직 쓰지 않았으면 한 번 더 주고, 먼저 준 것은 버린다. 그 밖에 이미 쓴 것을 다시 보내면 그 로그인을 모두 끊는다.
- 손님이 한 말은 세션이 끝나면(말로 주문의 답), 도움이 끝나면(`askedText`) 상태와 이벤트에서 지운다. 같은 요청의 기억에 남은 답에서도 지우므로, 그 뒤에 같은 `Idempotency-Key`로 다시 보내면 글만 비고 나머지는 같은 답이 온다. 도움에 관한 답은 처음부터 말을 빼고 기억한다. 도움이 끝나기 전이면 손님이 떠났어도 직원 화면에는 보인다.

## 8. 파일로 있는 읽기 주소

바뀌지 않는 것은 github.io에 파일로도 있다: `/v1/stores.json`, `/v1/stores/{지점}/catalog.json`, `layout.json`, `stock.json`, `/openapi.json`. 처음 메뉴판이고, 품절이나 새로 공개한 것은 보이지 않는다. 확장자 없는 `/v1/stores/{지점}/catalog`도 열리지만 github.io가 `application/octet-stream`으로 준다. 앱은 이 파일들을 쓰지 않고 3절의 다리로 부른다.
