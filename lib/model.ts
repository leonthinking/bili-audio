export class AppError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export type VideoPage = { page: number; cid: number; title: string; duration: number };
export type VideoInfo = {
  bvid: string; title: string; uploader: string; cover: string;
  suggestedTitle: string; suggestedArtist: string; artistNote: string;
  pages: VideoPage[]; selectedPage: number; suggestedStart: number;
};
export type AudioTrack = { id: number; codec: string; bandwidth: number; url: string; backups: string[] };
export type AudioInfo = { tracks: AudioTrack[]; selected: AudioTrack; losslessAvailable: boolean };

export function parseInput(input: unknown): { bvid: string; page: number; start: number } {
  if (typeof input !== 'string' || input.length > 2000) throw new AppError('请输入 B 站视频链接或 BV 号。');
  const text = input.trim();
  if (/^BV[0-9A-Za-z]{10}$/.test(text)) return { bvid: text, page: 1, start: 0 };
  // 支持粘贴 B 站的「标题 + 链接」分享文本；仅从文本提取正式视频 URL。
  const match = text.match(/https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/BV[0-9A-Za-z]{10}\b[^\s<>]*/);
  if (!match) throw new AppError('请使用 bilibili.com/video/BV… 的完整链接，暂不支持短链接。');
  const url = new URL(match[0]);
  const bvid = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/)?.[1];
  const page = Number(url.searchParams.get('p') ?? 1);
  const start = Number(url.searchParams.get('t') ?? 0);
  if (!bvid || !Number.isInteger(page) || page < 1 || page > 10000 || !Number.isFinite(start) || start < 0) {
    throw new AppError('链接中的分 P 或起始时间不正确。');
  }
  return { bvid, page, start };
}

export function field(value: unknown, name: string, max = 160): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new AppError(`${name}不能为空、包含控制字符或超过 ${max} 字。`);
  }
  return value.trim();
}

export function range(start: unknown, end: unknown, duration: number) {
  const a = start == null || start === '' ? 0 : Number(start);
  const b = end == null || end === '' ? duration : Number(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b > duration + 0.05 || a >= b) {
    throw new AppError('截取范围不正确：起点必须早于终点，且在音频时长内。');
  }
  if (b - a < 0.1) throw new AppError('截取片段至少需要 0.1 秒。');
  return { start: a, end: b, length: b - a };
}

export function fileName(title: string, bvid: string, page: number, pageCount: number) {
  // 控制 UTF-8 文件名字节数，避免中文名超出文件系统限制。
  let safe = title.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^[. ]+|[. ]+$/g, '') || '未命名';
  while (new TextEncoder().encode(safe).byteLength > 180) safe = Array.from(safe).slice(0, -1).join('');
  return `${safe} [${bvid}${pageCount > 1 ? `-P${page}` : ''}].m4a`;
}

export function suggest(title: string, uploader: string) {
  const song = title.match(/《([^》]+)》/)?.[1] ?? title.match(/【([^】]+)】/)?.[1];
  const cleaned = title.replace(/【[^】]*】/g, '').replace(/(?:完整版|官方视频|MV|Hi-Res音质)/gi, '').trim();
  return { suggestedTitle: (song && !/4K|现场|Live|AI偶像/i.test(song) ? song : cleaned || title).slice(0, 160),
    suggestedArtist: uploader.slice(0, 160), artistNote: '歌手暂填视频发布者，请按实际演唱者修改。' };
}

export function timeText(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), s = (ms % 60000) / 1000;
  return `${h ? String(h).padStart(2, '0') + ':' : ''}${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

export function parseTime(text: string): number | null {
  if (!text.trim()) return null;
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(text.trim())) return NaN;
  const parts = text.trim().split(':').map(Number);
  if (parts.slice(1).some(n => n >= 60)) return NaN;
  return parts.reduce((total, part) => total * 60 + part, 0);
}
