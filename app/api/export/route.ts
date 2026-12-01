import { videoInfo, audioInfo } from '@/lib/bilibili';
import { body, errorResponse } from '@/lib/http';
import { acquire, fileStream, prepare } from '@/lib/media';
import { AppError, field, fileName, range } from '@/lib/model';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request) {
  let release: (() => void) | undefined;
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  try {
    const input = await body(request);
    const title = field(input.title, '歌曲名'), artist = field(input.artist, '歌手');
    release = acquire();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(240000)]);
    const video = await videoInfo(input.bvid, signal);
    const page = video.pages.find(p => p.page === Number(input.page ?? 1));
    if (!page) throw new AppError('所选分 P 不存在。');
    const audio = await audioInfo(video.bvid, page.cid, signal);
    const duration = audio.duration || page.duration;
    const clip = range(input.start, input.end, duration);
    prepared = await prepare({ title, artist, bvid: video.bvid, videoTitle: video.title, uploader: video.uploader,
      page: page.page, start: clip.start, end: clip.end, trimmed: clip.start > 0 || clip.end < duration,
      coverUrl: video.cover, track: audio.selected }, signal);
    const result = prepared;
    const unlock = release;
    const cleanup = async () => { try { await result.cleanup(); } finally { unlock(); } };
    const name = fileName(title, video.bvid, page.page, video.pages.length);
    const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
    return new Response(fileStream(result.path, signal, cleanup), { headers: {
      'Content-Type': 'audio/mp4', 'Content-Length': String(result.size),
      'Content-Disposition': `attachment; filename="audio.m4a"; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    try { await prepared?.cleanup(); } finally { release?.(); }
    return errorResponse(error);
  }
}
