'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { decide } = require('../src/work-file-uploader');
const { createApprovedPoll, locallyAvailable, resolveWorkRoot } = require('../src/work-drive-onedrive');

test('CI shorthand is a work signal on the file name itself; personal/ext filters still win in the approved context', () => {
  // 2026-12-06 본편: 수입 CI 서류를 받으려고 WORK_RE 에 \bci\b 가 들어갔다. 그래서 «CI.pdf» 는 승인 폴더 안팎 모두 업무 신호로 통과한다
  //   (승인 폴더 전용 규칙이던 것을 본편이 전체로 넓힌 상태 — 이 PR 이 되돌리지 않는다).
  assert.equal(decide({ filename: 'CI.pdf' }), 'ok');
  assert.equal(decide({ filename: 'CI.pdf', approvedOneDrive: true }), 'ok');
  // 업무 신호가 전혀 없는 파일은 여전히 조용히 버린다(개인·확인 불가 파일이 서버로 새지 않게).
  assert.equal(decide({ filename: 'notes.pdf' }), 'no-signal');
  assert.equal(decide({ filename: '개인 CI.pdf', approvedOneDrive: true }), 'personal');
  assert.equal(decide({ filename: 'CI.pdf.crdownload', approvedOneDrive: true }), 'ext');
});

test('approved OneDrive tracks new nested files across restart, postpones placeholders and retries failed writes', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-onedrive-check-'));
  t.after(async () => {
    assert.equal(path.dirname(temp), os.tmpdir());
    await fs.rm(temp, { recursive: true, force: true });
  });
  const base = await fs.realpath(temp);
  const root = path.join(base, 'Documents', 'Work');
  const nested = path.join(root, '2026', 'week');
  await fs.mkdir(nested, { recursive: true });
  assert.equal(await resolveWorkRoot(base, 'Documents/Work'), root);
  assert.equal(await resolveWorkRoot(base, 'Documents/../outside'), null);
  const external = path.join(base, 'outside');
  await fs.mkdir(external);
  const link = path.join(path.dirname(root), 'Link');
  await fs.symlink(external, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await resolveWorkRoot(base, 'Documents/Link'), null);
  const stateFile = path.join(base, 'checkpoint.json');
  const data = '%PDF-1.7\n' + 'fixture'.repeat(200) + '\n%%EOF';
  const old = path.join(nested, '46-1 CI.pdf');
  await fs.writeFile(old, data);
  if (process.platform === 'win32') assert.equal(await locallyAvailable(old), true);
  let owner = 'assigned-owner', hydrated = false, accepts = false;
  let samples = [];
  const options = { root, stateFile, ownerId: 'assigned-owner', decide,
    getConfig: async () => ({ enabled: true, userId: owner, userName: 'Employee' }),
    ready: async () => hydrated, now: () => Date.now() + 10000,
    upload: async f => { samples.push(f.filename); return accepts; },
  };
  const first = createApprovedPoll(options);
  await first();
  assert.equal(samples.length, 0);
  const fresh = path.join(nested, 'CI.pdf');
  await fs.writeFile(fresh + '.crdownload', '%PDF-1.7\n%%EOF');
  const restart = createApprovedPoll(options);
  await restart();
  assert.equal(samples.length, 0);
  await fs.rename(fresh + '.crdownload', fresh);
  await restart();
  assert.equal(samples.length, 0);
  hydrated = true;
  owner = 'previous-owner';
  await restart();
  assert.equal(samples.length, 0);
  owner = 'assigned-owner';
  await restart();
  accepts = true;
  await createApprovedPoll(options)();
  await createApprovedPoll(options)();
  assert.deepEqual(samples, ['CI.pdf', 'CI.pdf']);
  assert.equal((await fs.readFile(stateFile, 'utf8')).includes('CI.pdf'), false);
});
