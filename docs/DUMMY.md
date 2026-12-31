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
    "staffPin": "1234"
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

바꾸거나 끌 때 (더미에만 있는 주소, `Idempotency-Key`와 토큰이 필요 없다):

```text
GET  /__dummy/state                       지금 상태 요약
GET  /__dummy/control                     지금 설정
PUT  /__dummy/control                     {"autopilot":true,"acceptMs":1200,"readyMs":20000,"pickupMs":180000,"claimHelpMs":4000,"doneHelpMs":12000,"cashMs":8000}
POST /__dummy/orders/{orderId}/advance    다음 상태로
PUT  /__dummy/stock/{storeId}/{targetKey} {"soldOut":true}
PUT  /__dummy/stores/{storeId}            {"open":false}, {"capabilities":{…}} 처럼 매장 설정 바꾸기
POST /__dummy/handoffs/claimed            {"code":"22자"} 키오스크가 읽은 것으로 하기 (crossDevice:false, 앱이 부른다)
POST /__dummy/fail                        {"operationId":"changeCart","code":"SOLD_OUT","times":1} 다음 번 요청을 일부러 실패시키기
POST /__dummy/reset                       처음으로
```

## 5. 기기가 다를 때의 인계 (`crossDevice: false`)

휴대폰과 키오스크가 서로 다른 더미를 쓰면 휴대폰이 받은 QR코드를 키오스크의 더미가 모른다. 그래서 더미의 QR코드 22자는 **그 자체에 담은 메뉴를 눌러 담는다**. 앱과 키오스크는 이것을 모른다. 실제 서버의 일회용 번호와 똑같이 뜻 없는 22자로 다룬다.

- 모양은 계약대로 `ON1/{지점}/{22자}`, 22자는 `^[A-Za-z0-9_-]{22}$`.
- 담는 것: 판 번호, 검사값, 메뉴판 버전, 만든 때, 매장·포장, 글자 크기, 번호 힌트, 줄마다 메뉴와 선택과 수량.
- `claimHandoffCode`를 받은 더미는 자기 것이면 그대로, 모르는 것이면 풀어서 장바구니를 만든다. 만든 지 60초(시계 차이 60초까지 봐줌)가 지났거나 이미 받은 것이면 `HANDOFF_EXPIRED`.
- 번호 힌트로 양쪽이 같은 번호(600~663)를 낸다.
- 22자에 다 안 들어가는 큰 장바구니(대략 여섯 줄 넘게)는 넘길 수 없다. `createHandoffCode`의 답 머리글에 `x-dummy-note: too-large`가 붙고, 키오스크에서는 만료된 QR코드로 보인다. 실제 서버에는 없는 제한이다.
- 휴대폰의 더미는 키오스크가 읽었는지 알 길이 없다. 앱이 `POST /__dummy/handoffs/claimed`를 부르면 `handoff.changed(CLAIMED)`를 내고, 그 뒤는 시간에 따라 결제 12초, 받기, 완성으로 간다. 앱은 `dummy:true`이고 `crossDevice:false`일 때만 넘기기 화면에 “더미 서버: 키오스크가 읽었으면 눌러 주세요” 단추를 보인다. NFC로 넘겼으면 6절의 답이 그 신호다.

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
