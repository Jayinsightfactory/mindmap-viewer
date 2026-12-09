'use strict';
/**
 * thumbnail-archive-drive.js — 화면 썸네일 Drive 업로더 (db-diet 전용)
 *
 * `src/event-archiver` 가 이미 갖고 있는 서비스 계정 인증·폴더 확보·멀티파트 업로드를 그대로 쓴다
 * (중복 구현 금지). 이 파일은 "어디에 어떤 이름으로 올리고, 올라갔는지 어떻게 확인하는가"만 정한다.
 *
 * 저장 위치
 *   GOOGLE_DRIVE_THUMBNAIL_FOLDER_ID (있으면 우선)
 *   없으면 기존 아카이브 상위 폴더(GOOGLE_DRIVE_ARCHIVE_FOLDER_ID / _CAPTURES_FOLDER_ID)
 *   하위에 `orbit-thumbnails/YYYY-MM/orbit-thumb-{userId}-{YYYY-MM-DD}-{seq}.json.gz`
 *
 * 환경변수
 *   GOOGLE_SERVICE_ACCOUNT_JSON        서비스 계정 키(필수). 이 드라이브는 서비스 계정 저장용량을 쓰므로
 *                                      폴더를 서비스 계정 이메일에 공유해 두어야 한다.
 *   GOOGLE_DRIVE_THUMBNAIL_FOLDER_ID   썸네일 전용 상위 폴더 ID (선택)
 */

const archiver = require('./event-archiver');

const ROOT_FOLDER_NAME = 'orbit-thumbnails';
const FOLDER_ENV = 'GOOGLE_DRIVE_THUMBNAIL_FOLDER_ID';

function thumbnailParentFolderId(env = process.env) {
  const dedicated = env && env[FOLDER_ENV] && String(env[FOLDER_ENV]).trim();
  if (dedicated) return dedicated;
  return archiver.getArchiveParentFolderId(env);
}

function isThumbnailDriveConfigured(env = process.env) {
  return Boolean(
    env && env.GOOGLE_SERVICE_ACCOUNT_JSON && String(env.GOOGLE_SERVICE_ACCOUNT_JSON).trim() &&
    thumbnailParentFolderId(env)
  );
}

/**
 * 업로더를 만든다. 반환값은 orbit-db-diet 이 기대하는 최소 계약만 지킨다.
 *   upload({ name, buffer, contentType, folderName }) → { fileId, name }
 *   verify(fileId) → boolean
 *
 * @param {object} [opts]
 * @param {object} [opts.env]            환경변수(기본 process.env)
 * @param {Function} [opts.tokenProvider] access token 공급자(기본 서비스 계정 JWT)
 */
function createDriveUploader({ env = process.env, tokenProvider } = {}) {
  const { BoundedMap } = require('./memory-bounds');
  const getToken = tokenProvider || archiver.getServiceAccountToken;
  const folderCache = new BoundedMap({ maxEntries: 500, ttlMs: 6 * 60 * 60 * 1000 }); // `${parentId}|${name}` → folderId
  let seq = 0;

  async function ensureFolder(token, name, parentId) {
    const key = `${parentId || 'root'}|${name}`;
    if (folderCache.has(key)) return folderCache.get(key);
    const id = await archiver.ensureDriveFolder(name, parentId, token);
    folderCache.set(key, id);
    return id;
  }

  async function upload({ name, buffer, contentType = 'application/gzip', folderName = ROOT_FOLDER_NAME, monthKey }) {
    const token = await getToken();
    const parentId = thumbnailParentFolderId(env);
    const rootId = await ensureFolder(token, folderName, parentId);
    const month = monthKey || new Date().toISOString().slice(0, 7);
    const monthId = await ensureFolder(token, month, rootId);
    seq += 1;
    const fileName = name || `orbit-thumb-${month}-${Date.now()}-${seq}.json.gz`;
    const uploaded = await archiver.uploadDriveBuffer(buffer, fileName, monthId, token, contentType);
    const fileId = typeof uploaded?.id === 'string' ? uploaded.id.trim() : '';
    if (!fileId) throw new Error(`Drive 업로드 응답에 파일 id 없음: ${JSON.stringify(uploaded).slice(0, 200)}`);
    return { fileId, name: fileName, folderId: monthId };
  }

  // "업로드/검증 완료 확인" — 올린 파일을 다시 읽어 0바이트·휴지통이 아닌지 본다.
  async function verify(fileId, { minBytes = 1 } = {}) {
    const token = await getToken();
    const meta = await archiver.getDriveFileMeta(fileId, token);
    if (!meta || meta.trashed === true) return false;
    return Number(meta.size || 0) >= minBytes;
  }

  return { upload, verify, isConfigured: () => isThumbnailDriveConfigured(env) };
}

module.exports = {
  ROOT_FOLDER_NAME,
  FOLDER_ENV,
  thumbnailParentFolderId,
  isThumbnailDriveConfigured,
  createDriveUploader,
};
