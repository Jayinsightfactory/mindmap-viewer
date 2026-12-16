'use strict';
// Explicit disposable loopback fixture only; never accepts a production DSN.
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { ARCHIVE_ID, EXTERNAL_ID, archiveReadSource } = require('../lib/archive-intake-identity');
const { readCursor } = require('../lib/intake-read-cursor');
(async () => {
  const db = new Client({ host: '127.0.0.1', port: 15473, user: 'postgres', password: 'fixture-only', database: 'postgres' });
  await db.connect();
  try {
    await db.query(`DROP TABLE IF EXISTS kakao_messages;
      CREATE TABLE kakao_messages (id integer, external_message_id text, chat_id text, chatroom text,
        user_id text, sender text, message text, message_type text, decryption_method text,
        original_encrypted text, source text, created_at timestamptz, imported_at timestamptz,
        timestamp_approximate boolean);
      INSERT INTO kakao_messages(chatroom,message,created_at,imported_at)
        SELECT 'fixture','identical synthetic','2026-01-01Z','2026-12-16Z' FROM generate_series(1,1005);
      INSERT INTO kakao_messages(external_message_id,chatroom,message,created_at,imported_at)
        VALUES('preserved','fixture','keyed synthetic','2026-01-01Z','2026-12-16Z');`);
    const ids = async () => (await db.query(`SELECT (${ARCHIVE_ID})::text AS id FROM ${archiveReadSource()} ORDER BY ${ARCHIVE_ID}`)).rows.map(r => r.id);
    const expected = await ids();
    assert.equal(new Set(expected).size, 1006);
    const old = await db.query(`SELECT (${EXTERNAL_ID})::text AS id FROM kakao_messages WHERE external_message_id='preserved'`);
    assert(expected.includes(old.rows[0].id));
    const scanned = []; let after = '0', bound;
    for (;;) {
      const page = await readCursor({ db, table: 'kakao_messages', columns: `${ARCHIVE_ID} AS id`, conditions: [], params: [], query: { afterId: after, ...(bound ? { upToId: bound } : {}), limit: '200' } });
      bound = page.highWaterId;
      scanned.push(...page.messages.map(r => r.id));
      if (page.messages.length < 200) break;
      after = page.messages.at(-1).id;
    }
    assert.deepEqual(scanned, expected);
    await db.query(`SET TIME ZONE 'America/New_York'`);
    assert.deepEqual(await ids(), expected);
    await db.query(`CREATE TABLE fixture_reordered AS SELECT * FROM kakao_messages ORDER BY random();
      DROP TABLE kakao_messages; ALTER TABLE fixture_reordered RENAME TO kakao_messages;`);
    await db.query('VACUUM FULL kakao_messages');
    assert.deepEqual(await ids(), expected);
    await db.query(`INSERT INTO kakao_messages(chatroom,message,created_at,imported_at) VALUES('fixture','identical synthetic','2026-01-01Z','2026-12-16Z')`);
    const added = await ids();
    assert.equal(added.length, 1007);
    assert(expected.every(id => added.includes(id)));
    console.log(JSON.stringify({ expected: 1006, received: scanned.length, missing: 0, duplicate: 0, timezoneStable: true, reorderStable: true, identicalAppendPreservesExisting: true }));
  } finally { await db.end(); }
})().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
