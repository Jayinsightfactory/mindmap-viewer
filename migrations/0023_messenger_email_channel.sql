-- 0023_messenger_email_channel.sql
-- messenger_messages 에 email 채널(네이버웍스 업무 메일)용 칸을 더한다. 2026-12-02.
--
-- 왜:
--   메일은 제목과 받는 사람·참조·첨부 목록이 있어야 업무 흐름을 읽을 수 있다.
--   본문은 기존 message 칸, 제목은 subject, 나머지는 meta(JSONB)에 둔다.
--   거래처별(상대 도메인 = chat_id) 조회를 위해 (channel, chat_id) 인덱스를 둔다.
--
-- 안전:
--   - ADD COLUMN IF NOT EXISTS, 기본값 없음 → 표를 다시 쓰지 않는다.
--   - 인덱스는 CONCURRENTLY IF NOT EXISTS → 수신(/api/messenger/import)을 막지 않는다.
--   - workspace_id 기본값과 0021 의 RLS 정책은 그대로 email 행에도 적용된다.
--   - src/migrate.js 가 트랜잭션 밖에서 문장 단위로 실행한다(0021·0022 와 같은 규칙).

ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS subject TEXT;
ALTER TABLE messenger_messages ADD COLUMN IF NOT EXISTS meta JSONB;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messenger_messages_chat
  ON messenger_messages (channel, chat_id);
