'use strict';
/**
 * response-compression.test.js
 * [2026-12-25 P0] gzip 응답 압축이 JSON API 는 압축하고,
 * SSE·x-no-compression·작은 응답은 건드리지 않는지 확인한다.
 */

const http = require('http');
const zlib = require('zlib');
const express = require('express');
const { middleware, filter } = require('../../src/response-compression');

// 큰 JSON 본문(1KB 초과)
const BIG = { items: Array.from({ length: 400 }, (_, i) => ({ id: i, text: '카톡 메시지 예시 ' + i, room: '수입방', ts: '2026-12-25T00:00:00+09:00' })) };

function request(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function startApp() {
  const app = express();
  app.use(middleware);
  app.get('/json', (req, res) => res.json(BIG));
  app.get('/small', (req, res) => res.json({ ok: true }));
  app.get('/sse', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.write('data: one\n\n');
    res.end('data: two\n\n');
  });
  app.get('/precompressed', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Encoding', 'gzip');
    res.end(zlib.gzipSync(JSON.stringify(BIG)));
  });
  app.get('/no-transform', (req, res) => {
    res.setHeader('Cache-Control', 'no-transform');
    res.json(BIG);
  });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

describe('response-compression', () => {
  let server;
  let port;

  beforeAll(async () => {
    server = await startApp();
    port = server.address().port;
  });

  afterAll((done) => {
    if (server.closeAllConnections) server.closeAllConnections();
    server.close(done);
  });

  test('JSON 응답은 gzip 으로 압축되고 원문과 같다', async () => {
    const r = await request(port, '/json', { 'Accept-Encoding': 'gzip' });
    expect(r.status).toBe(200);
    expect(r.headers['content-encoding']).toBe('gzip');
    expect(r.headers['content-type']).toMatch(/application\/json/);
    const raw = JSON.stringify(BIG);
    expect(r.body.length).toBeLessThan(Buffer.byteLength(raw) * 0.5);
    expect(JSON.parse(zlib.gunzipSync(r.body).toString('utf8'))).toEqual(BIG);
  });

  test('Accept-Encoding 이 없으면 압축하지 않는다', async () => {
    const r = await request(port, '/json', {});
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(r.body.toString('utf8'))).toEqual(BIG);
  });

  test('1KB 미만 응답은 압축하지 않는다', async () => {
    const r = await request(port, '/small', { 'Accept-Encoding': 'gzip' });
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(r.body.toString('utf8'))).toEqual({ ok: true });
  });

  test('x-no-compression 요청은 압축하지 않는다', async () => {
    const r = await request(port, '/json', { 'Accept-Encoding': 'gzip', 'x-no-compression': '1' });
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(r.body.toString('utf8'))).toEqual(BIG);
  });

  test('SSE(text/event-stream) 는 압축하지 않고 그대로 스트림된다', async () => {
    const r = await request(port, '/sse', { 'Accept-Encoding': 'gzip' });
    expect(r.headers['content-type']).toMatch(/text\/event-stream/);
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(r.body.toString('utf8')).toBe('data: one\n\ndata: two\n\n');
  });

  test('이미 Content-Encoding 이 붙은 응답은 다시 압축하지 않는다', async () => {
    const r = await request(port, '/precompressed', { 'Accept-Encoding': 'gzip' });
    expect(r.headers['content-encoding']).toBe('gzip');
    expect(JSON.parse(zlib.gunzipSync(r.body).toString('utf8'))).toEqual(BIG);
  });

  test('Cache-Control: no-transform 응답은 압축하지 않는다', async () => {
    const r = await request(port, '/no-transform', { 'Accept-Encoding': 'gzip' });
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(r.body.toString('utf8'))).toEqual(BIG);
  });

  test('filter 는 헤더만으로 SSE·x-no-compression 을 거른다', () => {
    const res = {
      getHeader: (name) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : undefined),
    };
    expect(filter({ headers: {} }, res)).toBe(false);
    const jsonRes = { getHeader: () => 'application/json' };
    expect(filter({ headers: { 'x-no-compression': 'true' } }, jsonRes)).toBe(false);
    expect(filter({ headers: { 'accept-encoding': 'gzip' } }, jsonRes)).toBe(true);
  });
});
