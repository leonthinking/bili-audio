import { audioInfo, publicAudio, videoInfo } from '@/lib/bilibili';
import { body, errorResponse } from '@/lib/http';
import { AppError } from '@/lib/model';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const input = await body(request);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25000)]);
    const video = await videoInfo(input.url, signal);
    const page = input.page == null ? video.selectedPage : Number(input.page);
    const selected = video.pages.find(p => p.page === page);
    if (!selected) throw new AppError('所选分 P 不存在。');
    const audio = await audioInfo(video.bvid, selected.cid, signal);
    return Response.json({ ...video, selectedPage: page, audio: publicAudio(audio), duration: audio.duration || selected.duration },
      { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}
