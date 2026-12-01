import { AppError, parseInput, suggest, type AudioInfo, type AudioTrack, type VideoInfo } from './model';
import { limitedBytes, remote, trustedUrl } from './network';

async function api(path: string, params: Record<string, string>, signal: AbortSignal) {
  const url = new URL(path, 'https://api.bilibili.com');
  url.search = new URLSearchParams(params).toString();
  const response = await remote(url.href, 'api', signal).catch(error => {
    if (error instanceof AppError) throw new AppError(`${path.endsWith('/view') ? '视频信息' : '音轨信息'}读取失败：${error.message}`, error.status);
    throw error;
  });
  const buffer = await limitedBytes(response, 3 * 1024 * 1024);
  let result;
  try { result = JSON.parse(buffer.toString()); } catch { throw new AppError('B 站返回了无法识别的数据。', 502); }
  if (result.code !== 0 || !result.data) {
    const message = [-404, 62002].includes(result.code) ? '视频不存在、已下架或暂不可访问。'
      : [87007, -10403].includes(result.code) ? '此视频需要额外权限，当前版本只支持公开音轨。'
      : '暂时无法解析此视频，请稍后重试。';
    throw new AppError(message, 502);
  }
  return result.data;
}

export async function videoInfo(input: unknown, signal: AbortSignal): Promise<VideoInfo> {
  const parsed = parseInput(input);
  const data = await api('/x/web-interface/view', { bvid: parsed.bvid }, signal);
  if (!Array.isArray(data.pages) || !data.pages.length) throw new AppError('视频没有可处理的分 P。', 502);
  const pages = data.pages.map((item: { page: number; cid: number; part: string; duration: number }) => ({
    page: item.page, cid: item.cid, title: item.part, duration: item.duration,
  }));
  if (!pages.some((p: { page: number }) => p.page === parsed.page)) throw new AppError('链接指定的分 P 不存在。');
  const uploader = String(data.owner?.name || '未知发布者');
  return { bvid: parsed.bvid, title: data.title, uploader, cover: trustedUrl(data.pic, 'cover').href,
    ...suggest(data.title, uploader), pages, selectedPage: parsed.page, suggestedStart: parsed.start };
}

export function selectAudio(data: { dash?: { audio?: unknown[]; flac?: { audio?: unknown } } }): AudioInfo {
  const source = data.dash?.audio ?? [];
  const tracks: AudioTrack[] = source.flatMap(item => {
    const t = item as Record<string, unknown>;
    if (!String(t.codecs).startsWith('mp4a.')) return [];
    const bandwidth = Number(t.bandwidth), id = Number(t.id);
    if (!Number.isFinite(bandwidth) || bandwidth <= 0 || !Number.isFinite(id)) return [];
    return [{ id, codec: String(t.codecs), bandwidth, url: trustedUrl(String(t.baseUrl ?? t.base_url), 'audio').href,
      backups: ((t.backupUrl ?? t.backup_url ?? []) as string[]).slice(0, 3).map(u => trustedUrl(u, 'audio').href) }];
  });
  tracks.sort((a, b) => b.bandwidth - a.bandwidth || b.id - a.id);
  if (!tracks.length) throw new AppError('没有可直接封装为 M4A 的公开 AAC 音轨。', 422);
  return { tracks, selected: tracks[0], losslessAvailable: !!data.dash?.flac?.audio };
}

export async function audioInfo(bvid: string, cid: number, signal: AbortSignal) {
  const data = await api('/x/player/playurl', { bvid, cid: String(cid), fnval: '4048', fnver: '0', fourk: '1' }, signal);
  return { ...selectAudio(data), duration: Number(data.timelength) / 1000 };
}

export function publicAudio(audio: AudioInfo) {
  return { id: audio.selected.id, codec: 'AAC', kbps: Math.round(audio.selected.bandwidth / 1000),
    losslessAvailable: audio.losslessAvailable, count: audio.tracks.length };
}
