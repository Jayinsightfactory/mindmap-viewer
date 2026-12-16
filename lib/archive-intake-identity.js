'use strict';

// All fields here are original intake facts. Mutable parser/analysis columns are
// deliberately excluded. Epoch values make identity independent of session timezone.
const IMMUTABLE_COLUMNS = [
  'chat_id', 'chatroom', 'user_id', 'sender', 'message', 'message_type',
  'decryption_method', 'original_encrypted', 'source', 'created_at', 'imported_at',
  'timestamp_approximate',
];
const FINGERPRINT = `jsonb_build_array(chat_id,chatroom,user_id,sender,message,message_type,
  decryption_method,original_encrypted,source,EXTRACT(EPOCH FROM created_at),
  EXTRACT(EPOCH FROM imported_at),timestamp_approximate)::text`;
const INTAKE_TIME = 'floor(EXTRACT(EPOCH FROM imported_at)*1000000)::numeric(20,0)*1152921504606846976::numeric';
const EXTERNAL_ID = `(${INTAKE_TIME} + ('x'||substr(md5('kakao:'||external_message_id),1,15))::bit(60)::bigint)::numeric(40,0)`;
const LEGACY_ID = `(${INTAKE_TIME} + ('x'||substr(md5('legacy-kakao-v1:'||${FINGERPRINT}||':'||__legacy_occurrence::text),1,15))::bit(60)::bigint)::numeric(40,0)`;
const ARCHIVE_ID = `CASE WHEN NULLIF(external_message_id,'') IS NOT NULL AND imported_at IS NOT NULL THEN ${EXTERNAL_ID}
  WHEN NULLIF(external_message_id,'') IS NULL AND id IS NOT NULL THEN id::numeric(40,0)
  WHEN id IS NULL AND NULLIF(external_message_id,'') IS NULL AND imported_at IS NOT NULL THEN ${LEGACY_ID}
  ELSE NULL END`;

function archiveReadSource(conditions = []) {
  const scope = conditions.length ? `(${conditions.join(' AND ')}) AND ` : '';
  // Only keyless rows enter the window. A complete identical group gets identities
  // 1..N, so its multiset survives page boundaries, physical reorder and VACUUM.
  // ctid orders indistinguishable copies within this snapshot; it is never hashed,
  // returned or saved. SQL scope is applied before numbering, LIMIT afterwards.
  return `(SELECT k.*, NULL::bigint AS __legacy_occurrence FROM kakao_messages k
    WHERE ${scope}NOT (id IS NULL AND NULLIF(external_message_id,'') IS NULL)
    UNION ALL
    SELECT k.*, ROW_NUMBER() OVER (PARTITION BY ${IMMUTABLE_COLUMNS.join(',')}
      ORDER BY k.ctid) AS __legacy_occurrence FROM kakao_messages k
    WHERE ${scope}id IS NULL AND NULLIF(external_message_id,'') IS NULL) AS intake_archive`;
}

module.exports = { ARCHIVE_ID, EXTERNAL_ID, FINGERPRINT, IMMUTABLE_COLUMNS, archiveReadSource };
