import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bundledFfmpeg from 'ffmpeg-static';
import { AppError, timeText } from './model';
import { download } from './network';
import type { AudioTrack } from './model';

export function ffmpeg(args: string[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const executable = process.env.FFMPEG_PATH || bundledFfmpeg;
    if (!executable) return reject(new AppError('未找到 FFmpeg，请重新安装依赖或设置 FFMPEG_PATH。', 503));
    const child = spawn(executable, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args],
      { shell: false, stdio: ['ignore', 'ignore', 'pipe'], signal, killSignal: 'SIGKILL' });
    // 不将 FFmpeg 的原始输出传给用户，防止泄漏临时路径或音源 URL。
    child.stderr.resume();
    child.once('error', error => {
      reject(signal.aborted ? signal.reason : new AppError('FFmpeg 无法启动，请检查安装或 FFMPEG_PATH。', 503));
    });
    child.once('close', code => code === 0 ? resolve() : reject(signal.aborted ? signal.reason
      : new AppError('音频封装或校验失败，请重新解析后重试。', 502)));
  });
}

export type MuxOptions = {
  source: string; cover: string; output: string; title: string; artist: string;
  videoTitle: string; uploader: string; bvid: string; page: number;
  start: number; end: number; trimmed: boolean;
};

export async function mux(options: MuxOptions, signal: AbortSignal) {
  const o = options;
  const cover = await readFile(o.cover);
  const codec = cover[0] === 0xff && cover[1] === 0xd8 ? 'mjpeg'
    : cover.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' : null;
  if (!codec) throw new AppError('原视频封面格式不受支持，当前支持 JPEG 和 PNG。', 422);
  const sourceUrl = `https://www.bilibili.com/video/${o.bvid}/?p=${o.page}${o.start ? `&t=${o.start}` : ''}`;
  const args = ['-y', ...(o.trimmed ? ['-ss', String(o.start)] : []),
    '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-i', o.source,
    '-protocol_whitelist', 'file,pipe', '-f', 'image2', '-pattern_type', 'none', '-c:v', codec, '-i', o.cover,
    ...(o.trimmed ? ['-t', String(o.end - o.start)] : []),
    '-map', '0:a:0', '-map', '1:v:0', '-c:a', 'copy', '-c:v', 'mjpeg',
    '-disposition:v:0', 'attached_pic', '-movflags', '+faststart', '-map_metadata', '-1',
    '-metadata', `title=${o.title}`, '-metadata', `artist=${o.artist}`,
    '-metadata', `album=${o.videoTitle}`, '-metadata', `description=${sourceUrl}`,
    '-metadata', `comment=视频发布者：${o.uploader}；BVID：${o.bvid}；分P：${o.page}；来源：${sourceUrl}；${o.trimmed ? `截取区间：${timeText(o.start)}–${timeText(o.end)}` : '完整音频'}；AAC 原编码封装。`,
    '-f', 'ipod', o.output];
  await ffmpeg(args, signal);
  await ffmpeg(['-xerror', '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-i', o.output, '-map', '0:a:0', '-f', 'null', '-'], signal);
  if ((await stat(o.output)).size < 100) throw new AppError('导出的文件为空。', 502);
}

export async function prepare(options: Omit<MuxOptions, 'source' | 'cover' | 'output'> & { track: AudioTrack; coverUrl: string }, signal: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(), 'bili-audio-'));
  let removed = false;
  const cleanup = async () => { if (!removed) { removed = true; await rm(dir, { recursive: true, force: true }); } };
  const source = join(dir, 'source.m4a'), cover = join(dir, 'cover.image'), output = join(dir, 'output.m4a');
  try {
    let downloaded = false;
    for (const url of [options.track.url, ...options.track.backups]) {
      try { await download(url, source, 'audio', signal); downloaded = true; break; }
      catch (error) { if (signal.aborted || error instanceof AppError && error.status === 413) throw error; }
    }
    if (!downloaded) throw new AppError('音轨下载失败，地址可能已过期或被限制，请重新解析。', 502);
    await download(options.coverUrl, cover, 'cover', signal);
    await mux({ ...options, source, cover, output }, signal);
    await rm(source); await rm(cover);
    return { path: output, size: (await stat(output)).size, cleanup };
  } catch (error) { await cleanup(); throw error; }
}

export function fileStream(path: string, signal: AbortSignal, cleanup: () => Promise<void>) {
  const source = createReadStream(path, { signal });
  source.on('error', () => {}); // abort 可能发生在消费者首次 pull 之前。
  const iterator = source[Symbol.asyncIterator]();
  let cleanupPromise: Promise<void> | undefined;
  const finish = () => cleanupPromise ??= (async () => {
    signal.removeEventListener('abort', onAbort);
    source.destroy();
    await cleanup();
  })();
  const onAbort = () => { void finish().catch(() => {}); };
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) { await finish(); controller.close(); } else controller.enqueue(value);
      } catch (error) { await finish(); controller.error(error); }
    },
    async cancel() { await finish(); },
  });
}

// 本地限制单任务；Vercel 上这是单实例限制，不声称是全局排队系统。
const active = globalThis as typeof globalThis & { __biliAudioBusy?: boolean };
export function acquire() {
  if (active.__biliAudioBusy) throw new AppError('已有一个任务在处理中，请稍后再试。', 429);
  active.__biliAudioBusy = true;
  return () => { active.__biliAudioBusy = false; };
}
