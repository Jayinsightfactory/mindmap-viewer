'use strict';
const { readCursor } = require('../../lib/intake-read-cursor');
describe('read-only intake ID cursor', () => {
  const run = (query, db) => readCursor({ db, table: 'messenger_messages', columns: 'id, chatroom, message', conditions: ['channel = $1', 'chatroom = $2'], params: ['whatsapp', 'fixture'], query });
  test('legacy calls retain their original contract', async () => {
    const db = { query: jest.fn() }; expect(await run({}, db)).toBeNull(); expect(db.query).not.toHaveBeenCalled();
  });
  test('one statement fixes snapshot, stable ID order and parameterized scope', async () => {
    const db = { query: jest.fn(async () => ({ rows: [{ total: '2', source_total: '2309', keyed_total: '2309', unique_total: '2309', latest_intake_id: '9007199254740993', high_water_id: '2012345678901234567890123456789012', prefix_count: '2307', messages: [{ id: '9007199254740991' }, { id: '9007199254740992' }] }] })) };
    const data = await run({ afterId: '9007199254740990', upToId: '2012345678901234567890123456789012', limit: '200' }, db);
    expect(db.query).toHaveBeenCalledTimes(1); const [sql, params] = db.query.mock.calls[0];
    expect(params).toEqual(['whatsapp','fixture','9007199254740990','2012345678901234567890123456789012']);
    expect(sql).toMatch(/ORDER BY id ASC/); expect(sql).toMatch(/prefix_count/); expect(sql).toMatch(/high_water_id/);
    expect(sql).toContain("jsonb_build_object('id',page.id::text)");
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|ALTER|CREATE)\b/);
    expect(data.highWaterId).toBe('2012345678901234567890123456789012'); expect(data.prefixCount).toBe(2307); expect(data.total).toBe(2);
  });
  test('null or colliding source IDs cannot report a completed empty page', async () => {
    const db = { query: jest.fn(async () => ({ rows: [{ source_total: '3', keyed_total: '2', unique_total: '2' }] })) };
    await expect(run({ afterId: '0' }, db)).rejects.toMatchObject({ status: 503, code: 'SOURCE_ID_UNSUPPORTED' });
    db.query.mockResolvedValue({ rows: [{ source_total: '3', keyed_total: '3', unique_total: '2' }] });
    await expect(run({ afterId: '0' }, db)).rejects.toMatchObject({ code: 'SOURCE_ID_UNSUPPORTED' });
  });
  test.each(['-1','1 OR 1=1','1.5','10000000000000000000000000000000000000000'])('rejects invalid ID %s before SQL', async afterId => {
    const db = { query: jest.fn() }; await expect(run({ afterId }, db)).rejects.toMatchObject({ status: 400 }); expect(db.query).not.toHaveBeenCalled();
  });
});
