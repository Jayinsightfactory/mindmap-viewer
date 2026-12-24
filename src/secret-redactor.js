'use strict';
/**
 * secret-redactor.js — W-2 프라이버시·비밀값 원천 마스킹 가드
 *
 * 수집 단계(클립보드·엑셀 셀/수식·키보드 입력·진단 로그)에서 원문을 폐기·마스킹한다.
 * 차단 대상:
 *   1) 비밀번호 앱 / 비밀번호·인증 입력 컨트롤 / 개인 사적 메신저·개인 웹 창
 *   2) 토큰·API 키 (sk-, ghp_, github_pat_, eyJ... JWT, Bearer, AKIA, xoxb-, AIza, password=... 등)
 *   3) 주민등록번호·외국인등록번호 / 휴대폰·전화번호 / 계좌번호 / 신용카드번호
 *
 * 마스킹 결과: 원문은 즉시 '[REDACTED_SECRET]' 으로 치환하고,
 * 형태(행·열·길이 버킷)와 마스킹 후 구조 해시(SHA-256)만 남긴다.
 */

const crypto = require('crypto');

const REDACTION_TOKEN = '[REDACTED_SECRET]';

const PASSWORD_APPS = [
  '1password', 'keychain', 'bitwarden', 'lastpass', 'dashlane',
  'keeper', 'enpass', 'roboform', 'nordpass', 'keepass', 'keepassxc',
];

const SENSITIVE_CONTROL_RE = new RegExp(
  [
    'password', 'passwd', '(?:^|[\\s_\\-.])pw(?:$|[\\s_\\-.])', '(?:^|[\\s_\\-.])pwd(?:$|[\\s_\\-.])',
    '비밀번호', '패스워드', '암호', '인증번호', '보안카드', '주민등록번호', '주민번호',
    '계좌번호', '카드번호', '(?:^|[\\s_\\-.])cvv(?:$|[\\s_\\-.])', '(?:^|[\\s_\\-.])cvc(?:$|[\\s_\\-.])',
    '(?:^|[\\s_\\-.])otp(?:$|[\\s_\\-.])', 'pin번호',
    'api[_\\s-]?key', 'access[_\\s-]?token', 'secret[_\\s-]?key', 'private[_\\s-]?key',
  ].join('|'),
  'i'
);

let _privacyGate = null;
function _getPrivacyGate() {
  if (_privacyGate) return _privacyGate;
  try { _privacyGate = require('./privacy-gate'); } catch { _privacyGate = null; }
  return _privacyGate;
}

function _isValidLuhn(digits) {
  const s = String(digits || '').replace(/\D/g, '');
  if (s.length < 13 || s.length > 19) return false;
  if (/^(\d)\1+$/.test(s)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let d = s.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function _lengthBucket(len) {
  if (!len || len <= 0) return '0';
  if (len <= 8) return '1-8';
  if (len <= 32) return '9-32';
  if (len <= 128) return '33-128';
  if (len <= 512) return '129-512';
  return '513+';
}

function _sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

/**
 * 민감 텍스트를 구조 골격으로 변환한 뒤 SHA-256 해시를 계산한다.
 * (원문 비밀값에 대한 레인보우/사전 역산 원천 차단)
 */
function computeStructureHash(maskedText) {
  const s = String(maskedText || '');
  const parts = s.split(REDACTION_TOKEN);
  const skeleton = parts
    .map((seg) => seg
      .replace(/[A-Za-z]+/g, (m) => `A${Math.min(m.length, 9)}`)
      .replace(/[가-힣]+/g, (m) => `K${Math.min(m.length, 9)}`)
      .replace(/\d+/g, (m) => `D${Math.min(m.length, 9)}`))
    .join(REDACTION_TOKEN);
  return _sha256(skeleton);
}

function computeContentFingerprint(maskedText) {
  return _sha256(String(maskedText || ''));
}

function inspectTabularShape(rawText) {
  const s = String(rawText == null ? '' : rawText);
  if (!s) {
    return { rowCount: 0, colCount: 0, tsvRows: 0, tsvCols: 0, isTabularTsv: false, isMultiRowTable: false, charLength: 0 };
  }
  const normalized = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  // 엑셀 복사 시 마지막 줄 빈 줄(\n) 하나가 붙으므로 꼬리 빈 줄만 제거
  while (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const nonEmptyLines = rawLines.filter((l) => l.trim().length > 0);
  const rowCount = nonEmptyLines.length;
  let maxCols = 0;
  let tabLineCount = 0;
  for (const line of nonEmptyLines) {
    if (line.includes('\t')) tabLineCount++;
    const cols = line.split('\t').length;
    if (cols > maxCols) maxCols = cols;
  }
  const colCount = rowCount > 0 ? Math.max(1, maxCols) : 0;
  const isTabularTsv = tabLineCount > 0 && colCount >= 2;
  const isMultiRowTable = isTabularTsv && rowCount >= 2;
  return {
    rowCount,
    colCount,
    tsvRows: rowCount,
    tsvCols: isTabularTsv ? colCount : (rowCount > 0 ? 1 : 0),
    isTabularTsv,
    isMultiRowTable,
    charLength: s.length,
  };
}

/**
 * 입력 컨텍스트(앱, 창 제목, 컨트롤 이름/ID/타입, URL)가 민감 영역인지 판정
 */
function isSensitiveContext(context = {}) {
  if (!context || typeof context !== 'object') return { sensitive: false, reason: null, kind: 'work' };

  const app = String(context.app || context.sourceApp || context.targetApp || '').toLowerCase();
  const windowTitle = String(context.windowTitle || context.sourceWindow || context.targetWindow || '');
  const windowClass = String(context.windowClass || context.sourceWindowClass || context.targetWindowClass || '');
  const controlName = String(context.controlName || context.targetControl || context.sourceControl || '');
  const controlId = String(context.controlId || '');
  const controlType = String(context.controlType || '');
  const url = String(context.url || '');

  if (context.isPassword === true || /password/i.test(controlType)) {
    return { sensitive: true, reason: 'password_field', kind: 'password_field' };
  }
  if (app && PASSWORD_APPS.some((p) => app.includes(p))) {
    return { sensitive: true, reason: 'password_app', kind: 'password_field' };
  }
  const ctlCombined = `${controlName}|${controlId}|${windowClass}`;
  if ((controlName || controlId) && SENSITIVE_CONTROL_RE.test(ctlCombined)) {
    return { sensitive: true, reason: 'sensitive_control', kind: 'password_field' };
  }
  if (windowTitle && /(?:비밀번호|password\s*manager|1password|bitwarden|lastpass|인증서\s*암호)/i.test(windowTitle)) {
    return { sensitive: true, reason: 'password_window', kind: 'password_field' };
  }

  const pg = context.privacyGate !== undefined ? context.privacyGate : _getPrivacyGate();
  if (pg && typeof pg.classify === 'function' && (app || windowTitle || url)) {
    try {
      const verdict = pg.classify({ app, windowTitle, url });
      if (verdict && !verdict.allow) {
        const isMessenger = verdict.kind === 'messenger_private' || verdict.kind === 'messenger_local';
        return {
          sensitive: true,
          reason: verdict.reason || verdict.kind,
          kind: isMessenger ? 'private_messenger' : verdict.kind,
          privacyVerdict: verdict,
        };
      }
    } catch {}
  }

  return { sensitive: false, reason: null, kind: 'work' };
}

const INLINE_RULES = [
  {
    type: 'bearer_token',
    re: /\bBearer\s+[A-Za-z0-9\-._~+/]{10,}=*/gi,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'jwt_token',
    re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'api_token',
    re: /\b(?:sk-(?:proj-|ant-|live-|test-|svcacct-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{25,}|orbit_[A-Za-z0-9_-]{16,})\b/g,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'credential_kv',
    re: /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|비밀번호|패스워드|인증키)\s*[:=]\s*)(['"]?)[^\s,'";]{3,}\2/gi,
    replace: (_m, prefix) => `${prefix}${REDACTION_TOKEN}`,
  },
  {
    type: 'card_number',
    re: /\b(?:\d{4}[-\s]){3}\d{4}\b|\b3[47]\d{2}[-\s]\d{6}[-\s]\d{5}\b/g,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'card_number',
    re: /\b[34569]\d{14,15}\b/g,
    replace: (match, _p1, _offset, _str, mark) => {
      if (_isValidLuhn(match)) {
        mark();
        return REDACTION_TOKEN;
      }
      return match;
    },
    conditional: true,
  },
  {
    type: 'rrn',
    re: /\b\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[-\s]?[1-8]\d{6}\b/g,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'bank_account',
    re: /((?:(?:국민|신한|우리|하나|기업|농협|축협|수협|새마을|우체국|카카오\s*뱅크|카뱅|토스\s*뱅크|케이\s*뱅크|SC\s*제일|씨티|대구|부산|경남|광주|전북|제주|IBK|KB|NH|KEB)(?:\s*은행)?|계좌(?:\s*번호)?|입금\s*계좌|송금\s*계좌|통장(?:\s*번호)?)[\s:：\-/()]*)(\d{2,6}(?:[-\s]\d{2,7}){1,3}|\d{10,14})(?!\d)/gi,
    replace: (_m, prefix) => `${prefix}${REDACTION_TOKEN}`,
  },
  {
    type: 'bank_account',
    re: /\b(?:\d{6}-\d{2}-\d{6}|\d{3}-\d{6}-\d{2}-\d{3}|(?:110|100|140|1002|1005)-\d{3}-\d{6}|3333-\d{2}-\d{7}|1000-\d{4}-\d{4}|(?:301|302|312|351|352|356)-\d{4}-\d{4}-\d{2}|\d{3}-\d{2}-\d{6}|\d{3}-\d{6}-\d{5})\b/g,
    replace: () => REDACTION_TOKEN,
  },
  {
    type: 'phone',
    re: /(^|[^\d])(01[016789][-. ]?\d{3,4}[-. ]?\d{4}|0(?:2|[3-6][1-5]|70|50\d)[-. ]\d{3,4}[-. ]\d{4})(?!\d)/g,
    replace: (_m, lead) => `${lead}${REDACTION_TOKEN}`,
  },
];

/**
 * 원문 문자열에서 비밀값·개인정보를 마스킹하고 형태·해시 메타만 반환한다.
 */
function redactText(rawText, context = {}) {
  const s = String(rawText == null ? '' : rawText);
  const shape = inspectTabularShape(s);
  const ctxCheck = isSensitiveContext(context);

  if (ctxCheck.sensitive) {
    const safeSkeleton = `blocked:${ctxCheck.kind}:${ctxCheck.reason}:rows=${shape.rowCount}:cols=${shape.colCount}:len=${_lengthBucket(s.length)}`;
    const hash = _sha256(safeSkeleton);
    return {
      maskedText: s.length > 0 ? REDACTION_TOKEN : '',
      redacted: s.length > 0 || true,
      redactedCount: s.length > 0 ? 1 : 0,
      redactedTypes: [ctxCheck.kind],
      blockedByContext: true,
      blockReason: ctxCheck.reason,
      blockKind: ctxCheck.kind,
      privacyVerdict: ctxCheck.privacyVerdict || null,
      length: s.length,
      lengthBucket: _lengthBucket(s.length),
      shape,
      structureHash: hash,
      contentFingerprint: hash,
    };
  }

  let out = s;
  let redactedCount = 0;
  const typesSet = new Set();

  for (const rule of INLINE_RULES) {
    if (rule.conditional) {
      out = out.replace(rule.re, (...args) => {
        let matched = false;
        const rep = rule.replace(args[0], args[1], args[2], args[3], () => { matched = true; });
        if (matched) {
          redactedCount++;
          typesSet.add(rule.type);
        }
        return rep;
      });
    } else {
      out = out.replace(rule.re, (...args) => {
        redactedCount++;
        typesSet.add(rule.type);
        return rule.replace(...args);
      });
    }
  }

  if (context && context.redactEmail) {
    out = out.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, () => {
      redactedCount++;
      typesSet.add('email');
      return REDACTION_TOKEN;
    });
  }

  return {
    maskedText: out,
    redacted: redactedCount > 0,
    redactedCount,
    redactedTypes: [...typesSet],
    blockedByContext: false,
    blockReason: null,
    blockKind: 'work',
    privacyVerdict: null,
    length: s.length,
    lengthBucket: _lengthBucket(s.length),
    shape,
    structureHash: computeStructureHash(out),
    contentFingerprint: computeContentFingerprint(out),
  };
}

/**
 * 엑셀/표 셀 단일 값 마스킹 (숫자형 단가·수량·날짜는 원형 유지, 비밀값 문자열/15~16자리 카드번호 등 즉시 마스킹)
 */
function redactCellValue(value, context = {}) {
  if (value === null || value === undefined || value === '') return value;
  if (typeof value === 'boolean') return value;
  if (value instanceof Date) return value;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return value;
    const absStr = String(Math.trunc(Math.abs(value)));
    if (absStr.length >= 15 && absStr.length <= 16 && _isValidLuhn(absStr)) {
      return REDACTION_TOKEN;
    }
    return value;
  }

  const s = String(value);
  if (!s) return s;
  const res = redactText(s, context);
  let out = res.maskedText;
  if (context.maxLen && out.length > context.maxLen && out !== REDACTION_TOKEN) {
    out = out.slice(0, context.maxLen) + '…';
  }
  return out;
}

module.exports = {
  REDACTION_TOKEN,
  PASSWORD_APPS,
  redactText,
  redactCellValue,
  isSensitiveContext,
  inspectTabularShape,
  computeStructureHash,
  computeContentFingerprint,
  _isValidLuhn,
};
