# 카톡 전체 방 알림 보관 (channel=kakao)

`POST /api/messenger/import`에 channel=kakao 를 추가한다. 운영 PC가 휴대폰 알림으로 모은 카카오톡 전체 방(승인·MOYI 연결 전 방, 1:1 포함)을 collector=android-notification 으로 올린다. 운영자가 방을 골라 업무 연결을 기획할 수 있게 하는 보관용이다.

- 기존 카톡 통로(`/api/kakao`, `kakao_messages`)와 그 읽는 쪽(kakao-intel-worker·orderflow-agent·교차 분석 SQL)에는 들어가지 않는다. 표·인증·마이그레이션 추가 없음.
- LINE 과 같이 방 ID(chat_id)가 없거나 본문·방 이름·ID가 정규화에서 달라지는 입력은 `kakao-lossy-or-incomplete` 로 거절한다.
- 조회는 기존 관리자 전용 `GET /api/messenger/messages?channel=kakao&...`, `GET /api/messenger/rooms`.
- messenger_messages 를 channel 구분 없이 읽는 쪽이 있으면 kakao 행을 제외하도록 확인해야 한다.

카톡 발송, ERP 수정, 기존 카톡 수집 변경은 없다.
