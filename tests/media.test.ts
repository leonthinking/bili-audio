import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, access, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import bundledFfmpeg from 'ffmpeg-static';
import { acquire, fileStream, mux, prepare } from '../lib/media';

const executable = process.env.FFMPEG_PATH || bundledFfmpeg!;
test('真实 FFmpeg：封装 AAC、嵌入封面和标签，压缩音频包逐字节保留', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bili-audio-test-'));
  const source = join(dir, 'source.m4a'), cover = join(dir, 'cover.jpg'), output = join(dir, 'result.m4a');
  const run = (args: string[]) => execFileSync(executable, ['-nostdin', '-hide_banner', ...args], { encoding: 'utf8' });
  try {
    run(['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', source]);
    run(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128', '-frames:v', '1', '-update', '1', cover]);
    await mux({ source, cover, output, title: '世界的理想', artist: '五条人', bvid: 'BV18LFzz1Ekh', page: 1,
      videoTitle: '测试现场', uploader: '测试发布者', start: 0, end: 2, trimmed: false }, AbortSignal.timeout(15000));
    const hash = (path: string) => run(['-v', 'error', '-i', path, '-map', '0:a:0', '-c:a', 'copy', '-f', 'hash', '-hash', 'sha256', '-']);
    assert.equal(hash(source), hash(output));
    const { spawnSync } = await import('node:child_process');
    const details = spawnSync(executable, ['-hide_banner', '-i', output, '-map', '0:a:0', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    assert.match(details, /世界的理想/); assert.match(details, /五条人/);
    assert.match(details, /attached pic/); assert.match(details, /bilibili.com/);
    const bytes = await new Response(fileStream(output, AbortSignal.timeout(1000), () => rm(dir, { recursive: true, force: true }))).arrayBuffer();
    assert.ok(bytes.byteLength > 1000); await assert.rejects(access(dir));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('互斥锁可释放；失败下载会清理任务目录', async () => {
  const release = acquire(); assert.throws(acquire); release(); acquire()();
  const before = new Set((await readdir(tmpdir())).filter(name => name.startsWith('bili-audio-')));
  await assert.rejects(prepare({ title: 'test', artist: 'test', bvid: 'BV18LFzz1Ekh', page: 1, videoTitle: 'test', uploader: 'test',
    start: 0, end: 2, trimmed: false, coverUrl: 'http://127.0.0.1/a.jpg',
    track: { id: 1, bandwidth: 1, codec: 'mp4a.40.2', url: 'http://127.0.0.1/a', backups: [] } }, AbortSignal.timeout(1000)));
  const after = (await readdir(tmpdir())).filter(name => name.startsWith('bili-audio-') && !before.has(name));
  assert.deepEqual(after, []);
});

test('消费者停读后 abort 仍会清理文件并释放锁', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bili-audio-test-'));
  const path = join(dir, 'large'); await writeFile(path, Buffer.alloc(1024 * 1024));
  const abort = new AbortController(); const release = acquire();
  let cleaned = 0;
  const stream = fileStream(path, abort.signal, async () => { cleaned++; await rm(dir, { recursive: true, force: true }); release(); });
  try {
    // 等待一次自动预取，但不消费整个流。
    await new Promise(resolve => setTimeout(resolve, 30));
    abort.abort();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(cleaned, 1); await assert.rejects(access(dir));
    acquire()();
    await stream.cancel(); assert.equal(cleaned, 1);
  } finally { await stream.cancel().catch(() => {}); await rm(dir, { recursive: true, force: true }); release(); }
});
