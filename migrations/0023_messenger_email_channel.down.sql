-- 0023_messenger_email_channel.down.sql
-- 0023 롤백: 인덱스만 되돌린다. subject·meta 칸은 email 글이 들어 있을 수 있어 지우지 않는다
-- (지워야 하면 email 행을 먼저 따로 보관한 뒤 수동으로 DROP COLUMN 한다).
DROP INDEX CONCURRENTLY IF EXISTS idx_messenger_messages_chat;
DELETE FROM _migrations WHERE name = '0023_messenger_email_channel.sql';
