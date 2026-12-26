'use strict';
/**
 * input-capture-config.js — 숫자패드·창 읽기(inputDetail)와 저장 전후 화면(pairCapture)을 켤지 정한다.
 *
 * 켜짐 = 저장소 공통 스위치(config/input-capture.json)가 true 이고, 그 PC 설정(~/.orbit/capture-config.json)이 끄지 않았을 때.
 *   → 공통 스위치를 false 로 바꾸면 PC 설정과 상관없이 모두 꺼진다.
 *   → 공통 파일이 없거나 깨졌으면 꺼진 것으로 본다. 전후 화면은 inputDetail 없이는 켜지지 않는다.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const GLOBAL_PATH = path.join(__dirname, '..', 'config', 'input-capture.json');
const LOCAL_PATH = path.join(os.homedir(), '.orbit', 'capture-config.json');

function _json(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) || {}; } catch { return {}; } }

/** @returns {{ detail: boolean, pair: boolean, pairOptions: object }} */
function read(globalPath = GLOBAL_PATH, localPath = LOCAL_PATH) {
  const g = _json(globalPath), l = _json(localPath);
  const notOff = (o) => !(o && o.enabled === false);
  const detail = g.inputDetail === true && notOff(l.inputDetail);
  const { enabled, ...pairOptions } = l.pairCapture || {};
  return { detail, pair: detail && g.pairCapture === true && notOff(l.pairCapture), pairOptions };
}

module.exports = { read, GLOBAL_PATH, LOCAL_PATH };
