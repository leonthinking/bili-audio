import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, range, fileName, parseTime, timeText, field } from '../lib/model';
import { selectAudio } from '../lib/bilibili';
import { trustedUrl, limitedBytes, remote } from '../lib/network';
import { body, checkAccess } from '../lib/http';

test('解析视频分享文本、BV、分P和时间', () => {
  assert.deepEqual(parseInput('BV1WRhezaEL5'), { bvid: 'BV1WRhezaEL5', page: 1, start: 0 });
  assert.deepEqual(parseInput('【晚安】 https://www.bilibili.com/video/BV1WRhezaEL5/?p=2&t=80.5'), { bvid: 'BV1WRhezaEL5', page: 2, start: 80.5 });
  for (const input of ['https://example.com/BV1WRhezaEL5', 'file:///etc/passwd', 'https://www.bilibili.com/video/BV1WRhezaEL5/?p=-1', 'https://www.bilibili.com/video/BV1WRhezaEL5/?t=NaN']) {
    assert.throws(() => parseInput(input));
  }
});

test('时间范围必须有限、有序、不越界', () => {
  assert.deepEqual(range(null, null, 288), { start: 0, end: 288, length: 288 });
  assert.equal(parseTime('02:55:56.000'), 10556);
  assert.equal(parseTime('80.5'), 80.5);
  assert.ok(Number.isNaN(parseTime('00:70')));
  assert.equal(timeText(59.9999), '01:00.000');
  assert.equal(timeText(3599.9999), '01:00:00.000');
  assert.equal(parseTime(timeText(3599.9999)), 3600);
  for (const [a, b] of [[10, 1], [-1, 5], [1, 300], [NaN, 6], [0, Infinity], [1, 1.01]]) assert.throws(() => range(a, b, 288));
});

test('文件名清理路径符号，中文长名不超过文件系统限制', () => {
  assert.equal(fileName('../晚安/x', 'BV1WRhezaEL5', 1, 1), '_晚安_x [BV1WRhezaEL5].m4a');
  assert.ok(Buffer.byteLength(fileName('长'.repeat(160), 'BV1WRhezaEL5', 1, 1)) < 255);
  assert.match(fileName('晚安', 'BV1WRhezaEL5', 2, 2), /-P2/);
  assert.throws(() => field('a\nTITLE=注入', '标题'));
});

test('只允许平台域名，阻止任意地址、伪装后缀、端口和协议', () => {
  assert.equal(trustedUrl('http://i0.hdslb.com/a.jpg', 'cover').protocol, 'https:');
  for (const url of ['http://127.0.0.1/a', 'https://evilbilivideo.com/a', 'https://a.bilivideo.com.evil.org/a', 'file:///etc/passwd', 'https://user:pass@a.bilivideo.com/a', 'https://a.bilivideo.com:8000/a']) assert.throws(() => trustedUrl(url, 'audio'));
});

test('AAC 按实际码率选择；相同码率优先较高档，不将 FLAC 当 AAC', () => {
  const track = (id: number, bandwidth: number, codecs = 'mp4a.40.2') => ({ id, bandwidth, codecs, baseUrl: 'https://a.bilivideo.com/audio' });
  const result = selectAudio({ dash: { audio: [track(30216, 64000), track(30280, 190000), track(30232, 190000), track(30251, 900000, 'fLaC')], flac: { audio: {} } } });
  assert.equal(result.selected.id, 30280);
  assert.equal(result.tracks.length, 3);
  assert.equal(result.losslessAvailable, true);
  assert.throws(() => selectAudio({ dash: { audio: [] } }));
});

test('读取内容有硬上限', async () => {
  await assert.rejects(limitedBytes(new Response('123456'), 5));
  assert.equal((await limitedBytes(new Response('12345'), 5)).length, 5);
});

test('重定向不能跳转到本地网络', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } });
  try { await assert.rejects(remote('https://a.bilivideo.com/audio', 'audio', AbortSignal.timeout(1000))); }
  finally { globalThis.fetch = original; }
});

test('拒绝跨站请求和超长 JSON，口令只通过请求头', async () => {
  assert.doesNotThrow(() => checkAccess(new Request('http://localhost:3000/api/inspect', { headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } })));
  assert.throws(() => checkAccess(new Request('http://localhost:3000/api/export', { headers: { origin: 'https://evil.example' } })));
  const request = new Request('http://localhost:3000/api/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'x'.repeat(9000) }) });
  await assert.rejects(body(request));
  const old = process.env.APP_PASSWORD;
  process.env.APP_PASSWORD = 'local-secret';
  try {
    assert.throws(() => checkAccess(new Request('http://localhost/api/inspect')));
    assert.doesNotThrow(() => checkAccess(new Request('http://localhost/api/inspect', { headers: { authorization: 'Bearer local-secret' } })));
  } finally { if (old === undefined) delete process.env.APP_PASSWORD; else process.env.APP_PASSWORD = old; }
});
