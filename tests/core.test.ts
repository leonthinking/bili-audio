import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, range, fileName, parseTime, timeText, field } from '../lib/model';
import { selectAudio, videoInfo, audioInfo } from '../lib/bilibili';
import { trustedUrl, limitedBytes, remote, download, API_USER_AGENT } from '../lib/network';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
  assert.equal(trustedUrl('https://upos-hz-mirrorakam.akamaized.net/audio', 'audio').hostname, 'upos-hz-mirrorakam.akamaized.net');
  for (const url of ['https://other.akamaized.net/a', 'https://upos-hz-mirrorakam.akamaized.net.evil.com/a']) assert.throws(() => trustedUrl(url, 'audio'));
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

test('不可信CDN候选被过滤，不阻断有效最高码率的安全备用地址', () => {
  const safe = 'https://upos-sz-mirrorcosov.bilivideo.com/audio';
  const tracks = [
    { id: 30280, bandwidth: 190000, codecs: 'mp4a.40.2', baseUrl: 'https://untrusted.example/a', backupUrl: [safe] },
    { id: 30232, bandwidth: 128000, codecs: 'mp4a.40.2', baseUrl: safe, backupUrl: ['http://127.0.0.1/private', 'https://evil.example/a'] },
    { id: 30216, bandwidth: 64000, codecs: 'mp4a.40.2', baseUrl: 'https://evil.example/a' },
  ];
  const result = selectAudio({ dash: { audio: tracks } });
  assert.equal(result.selected.id, 30280);
  assert.equal(result.selected.url, safe);
  assert.equal(result.tracks.length, 2);
  assert.deepEqual(result.tracks.flatMap(t => [t.url, ...t.backups]), [safe, safe]);
  assert.throws(() => selectAudio({ dash: { audio: [tracks[2]] } }));
  assert.equal(selectAudio({ dash: { audio: [{ ...tracks[1], backupUrl: 'bad shape' }] } }).selected.url, safe);
});

test('重定向不能跳转到本地网络', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } });
  try { await assert.rejects(remote('https://a.bilivideo.com/audio', 'audio', AbortSignal.timeout(1000))); }
  finally { globalThis.fetch = original; }
});

test('正常视频解析与音轨查询使用项目API标识，不携带登录Cookie', async () => {
  const original = globalThis.fetch;
  const called: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(url.hostname, 'api.bilibili.com');
    assert.equal(headers.get('User-Agent'), API_USER_AGENT);
    assert.equal(headers.get('Accept'), 'application/json');
    assert.equal(headers.get('Cookie'), null);
    assert.equal(headers.get('Range'), null);
    assert.equal(init?.redirect, 'manual');
    called.push(url.pathname);
    const data = url.pathname.endsWith('/view') ? {
      bvid: 'BV1WRhezaEL5', title: '《测试歌曲》现场', pic: 'https://i0.hdslb.com/cover.jpg', owner: { name: '测试发布者' },
      pages: [{ page: 1, cid: 123, part: '上半场', duration: 10 }, { page: 2, cid: 456, part: '下半场', duration: 20 }],
    } : { timelength: 20000, dash: { audio: [{ id: 30280, bandwidth: 190000, codecs: 'mp4a.40.2', baseUrl: 'https://a.bilivideo.com/audio' }] } };
    return Response.json({ code: 0, data });
  };
  try {
    const video = await videoInfo('https://www.bilibili.com/video/BV1WRhezaEL5/?p=2&t=3.5', AbortSignal.timeout(1000));
    assert.equal(video.selectedPage, 2);
    assert.equal(video.suggestedStart, 3.5);
    assert.equal(video.suggestedTitle, '测试歌曲');
    assert.equal(video.uploader, '测试发布者');
    assert.equal(video.pages[1].cid, 456);
    const audio = await audioInfo(video.bvid, video.pages[1].cid, AbortSignal.timeout(1000));
    assert.equal(audio.duration, 20);
    assert.equal(audio.selected.id, 30280);
    assert.deepEqual(called, ['/x/web-interface/view', '/x/player/playurl']);
  } finally { globalThis.fetch = original; }
});

test('音轨使用完整Range请求，只接受完整Content-Range且核对实际字节数', async () => {
  const original = globalThis.fetch;
  const dir = await mkdtemp(join(tmpdir(), 'bili-range-test-'));
  const target = join(dir, 'audio.m4a');
  const signal = AbortSignal.timeout(3000);
  let contentRange = 'bytes 0-1023/1024';
  globalThis.fetch = async (_url, init) => {
    assert.equal(new Headers(init?.headers).get('range'), 'bytes=0-');
    return new Response(Buffer.alloc(1024), { status: 206, headers: { 'content-range': contentRange } });
  };
  try {
    await download('https://a.bilivideo.com/audio', target, 'audio', signal);
    assert.equal((await readFile(target)).length, 1024);
    for (const invalid of ['bytes 0-1023/7000000', 'bytes 1-1024/1025', 'bytes 0-1023/*', '']) {
      contentRange = invalid;
      await assert.rejects(download('https://a.bilivideo.com/audio', target, 'audio', signal));
    }
    contentRange = 'bytes 0-2047/2048';
    await assert.rejects(download('https://a.bilivideo.com/audio', target, 'audio', signal));
  } finally { globalThis.fetch = original; await rm(dir, { recursive: true, force: true }); }
});

test('明确充电专属视频在获取音轨前拒绝，不误当公开视频', async () => {
  const original = globalThis.fetch;
  try {
    for (const flags of [{ is_upower_exclusive: true }, { is_upower_exclusive: 1 }, { is_upower_exclusive_with_qa: true }]) {
      globalThis.fetch = async () => Response.json({ code: 0, data: { ...flags,
        title: '充电内容', pic: 'https://i0.hdslb.com/cover.jpg', pages: [{ page: 1, cid: 123, part: 'P1', duration: 288 }] } });
      await assert.rejects(videoInfo('BV1WRhezaEL5', AbortSignal.timeout(1000)), (error: any) => error.status === 403 && /充电/.test(error.message));
    }
  } finally { globalThis.fetch = original; }
});

test('明确试看或DRM音轨被拒绝，完整公开AAC仍可用', async () => {
  const original = globalThis.fetch;
  const source = { timelength: 6000, dash: { audio: [{ id: 30280, bandwidth: 190000, codecs: 'mp4a.40.2', baseUrl: 'https://a.bilivideo.com/audio' }] } };
  try {
    for (const flags of [{ accept_description: ['试看'] }, { accept_description: ['高清试看'] }, { is_drm: true }, { is_drm: 1 }]) {
      globalThis.fetch = async () => Response.json({ code: 0, data: { ...source, ...flags } });
      await assert.rejects(audioInfo('BV1WRhezaEL5', 123, AbortSignal.timeout(1000)), (error: any) => error.status === 403);
    }
    globalThis.fetch = async () => Response.json({ code: 0, data: { ...source, accept_description: ['高清'], is_drm: false } });
    assert.equal((await audioInfo('BV1WRhezaEL5', 123, AbortSignal.timeout(1000))).duration, 6);
  } finally { globalThis.fetch = original; }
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
