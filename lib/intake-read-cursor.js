'use strict';

// One PostgreSQL statement gives metadata and rows the same MVCC snapshot.
// IDs are storage IDs, never the original message timestamp.
const ARCHIVE_ID = "CASE WHEN NULLIF(external_message_id,'') IS NOT NULL AND imported_at IS NOT NULL THEN (floor(EXTRACT(EPOCH FROM imported_at)*1000000)::numeric(20,0)*1152921504606846976::numeric + ('x'||substr(md5('kakao:'||external_message_id),1,15))::bit(60)::bigint)::numeric(40,0) WHEN NULLIF(external_message_id,'') IS NULL AND id IS NOT NULL THEN id::numeric(40,0) ELSE NULL END";
async function readCursor({ db, table, columns, conditions, params, query }) {
  if (query.afterId === undefined) return null;
  const valid = value => /^\d{1,40}$/.test(String(value));
  if (!valid(query.afterId) || (query.upToId !== undefined && !valid(query.upToId))) {
    const error = new Error('invalid intake cursor'); error.status = 400; throw error;
  }
  const values = [...params, String(query.afterId), query.upToId === undefined ? null : String(query.upToId)];
  const after = `$${params.length + 1}::numeric(40,0)`, bound = `$${params.length + 2}::numeric(40,0)`;
  const limit = Math.min(1000, Math.max(1, parseInt(query.limit, 10) || 100));
  const result = await db.query(`WITH scoped AS NOT MATERIALIZED (
    SELECT ${columns} FROM ${table} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
  ), meta AS (
    SELECT COUNT(*) AS source_total, COUNT(id) AS keyed_total, COUNT(DISTINCT id) AS unique_total,
      COALESCE(MAX(id),0)::text AS latest_intake_id,
      LEAST(COALESCE(${bound},MAX(id),0),COALESCE(MAX(id),0)) AS high_water_id,
      COUNT(*) FILTER (WHERE id <= ${after}) AS prefix_count
    FROM scoped
  ), page AS (
    SELECT * FROM scoped WHERE id > ${after} AND id <= (SELECT high_water_id FROM meta)
    ORDER BY id ASC LIMIT ${limit}
  ) SELECT meta.*, high_water_id::text AS high_water_id,
    (SELECT COUNT(*) FROM scoped WHERE id > ${after} AND id <= meta.high_water_id) AS total,
    COALESCE((SELECT json_agg(to_jsonb(page) || jsonb_build_object('id',page.id::text) ORDER BY id ASC) FROM page),'[]'::json) AS messages FROM meta`, values);
  const row = result.rows[0];
  if (Number(row.keyed_total) !== Number(row.source_total) || Number(row.unique_total) !== Number(row.source_total)) {
    const error = new Error('stable intake ID unavailable or collision'); error.status = 503; error.code = 'SOURCE_ID_UNSUPPORTED'; throw error;
  }
  return { ok: true, intakeCursorVersion: 1, total: Number(row.total), source_total: Number(row.source_total),
    latest_intake_id: String(row.latest_intake_id), highWaterId: String(row.high_water_id),
    prefixCount: Number(row.prefix_count), limit, offset: 0, messages: row.messages };
}
module.exports = { readCursor, ARCHIVE_ID };
