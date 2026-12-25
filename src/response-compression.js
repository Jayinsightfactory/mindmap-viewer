'use strict';
// [2026-12-25 P0] 응답 gzip/brotli 압축 미들웨어.
// Express 에 compression 이 없어 JSON 응답이 압축 없이(원본 크기 그대로) 나가
// Railway egress 가 월 ~736GB pace 까지 올라갔다. 같은 내용을 gzip 으로 내보내면
// 바이트가 13~18%(큰 목록은 4~12%)로 줄어든다.
//
// 압축하지 않는 경우:
//   - 요청에 `x-no-compression` 헤더가 있을 때
//   - SSE/실시간 스트림 (`text/event-stream`) — 버퍼링되면 실시간 전달이 깨진다
//   - `Cache-Control: no-transform` 이 붙은 응답
//   - 이미 `Content-Encoding` 이 설정된 응답 (compression 패키지가 건너뜀)
//   - compressible 이 false 인 타입(이미지·zip/xlsx 등 이미 압축된 형식)
//   - 1KB 미만 응답

const compression = require('compression');

const STREAMING_TYPE = /^\s*text\/event-stream\b/i;
const NO_TRANSFORM = /(?:^|,)\s*no-transform\s*(?:,|$)/i;

function headerString(v) {
  if (Array.isArray(v)) return v.join(', ');
  return v == null ? '' : String(v);
}

function filter(req, res) {
  // 요청자가 명시적으로 압축을 거부하면 건너뛴다.
  if (req.headers && req.headers['x-no-compression']) return false;

  const ct = headerString(res.getHeader('Content-Type'));
  if (ct && STREAMING_TYPE.test(ct)) return false;

  const cc = headerString(res.getHeader('Cache-Control'));
  if (cc && NO_TRANSFORM.test(cc)) return false;

  // 나머지는 compression 기본 필터(compressible + Accept-Encoding 협상)에 맡긴다.
  return compression.filter(req, res);
}

const middleware = compression({
  threshold: 1024,
  filter,
});

module.exports = { middleware, filter };
