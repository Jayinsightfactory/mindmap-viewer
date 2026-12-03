# LINE 업무방 수신

`POST /api/messenger/import`의 channel=line을 추가한다. 기존 수신 인증과 관리자 조회 인증을 유지하고 기존 messenger_messages 표를 사용한다. 채널별 유일키가 있으므로 다른 메신저 기록과 섞이지 않는다. 새 테이블/마이그레이션은 없다.

LINE은 방 ID가 없거나 본문/제목/ID가 정규화 과정에서 잘리는 입력을 거절한다. `GET /api/messenger/messages?channel=line&chat_id=...&externalMessageId=...`로 원문을 정확히 재조회한다. 수집기는 응답의 rejected를 확인하고 실제 본문·작성자·시각을 재대조해야 한다. imported+skipped 합만으로 성공 처리하지 않는다.

LINE 앱 메시지 발송, ERP 수정, 기존 데몬 수집 변경은 없다. 테스트22개 통과. 실제 운영 적재·배포는 미검증이다. 본편 병합은 저장소 AGENTS.md의 업무시간 제한을 따른다.
