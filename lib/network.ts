import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { AppError } from './model';

export const USER_AGENT = 'Mozilla/5.0';
type Kind = 'api' | 'audio' | 'cover';

export function trustedUrl(input: string, kind: Kind) {
  let url: URL;
  try { url = new URL(input); } catch { throw new AppError('音源地址无效。', 502); }
  const host = url.hostname.toLowerCase();
  const suffix = (domain: string) => host === domain || host.endsWith('.' + domain);
  const allowed = kind === 'api' ? host === 'api.bilibili.com'
    : kind === 'cover' ? suffix('hdslb.com') : suffix('bilivideo.com') || suffix('bilivideo.cn');
  if (!allowed || url.username || url.password || (url.port && !['80', '443'].includes(url.port)) || !['https:', 'http:'].includes(url.protocol)) {
    throw new AppError('音源地址不在允许的 B 站域名范围内。', 502);
  }
  url.protocol = 'https:';
  url.port = '';
  return url;
}

export async function remote(input: string, kind: Kind, signal: AbortSignal) {
  let url = trustedUrl(input, kind);
  for (let i = 0; i < 4; i++) {
    const response = await fetch(url, { redirect: 'manual', cache: 'no-store', signal,
      headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.bilibili.com/' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) break;
      url = trustedUrl(new URL(location, url).href, kind);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (kind === 'api') console.warn('[bili-audio] upstream API rejected request', { path: url.pathname, status: response.status });
      if ([403, 412, 429].includes(response.status)) throw new AppError('B 站暂时限制了当前请求，请稍后再试。', 502);
      throw new AppError('无法获取视频素材，请稍后重新解析。', 502);
    }
    return response;
  }
  throw new AppError('素材地址重定向次数过多。', 502);
}

export async function limitedBytes(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new AppError('服务器返回了空内容。', 502);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new AppError('返回的数据超过了允许的大小。', 413);
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); }
}

export async function download(input: string, path: string, kind: 'audio' | 'cover', signal: AbortSignal) {
  const response = await remote(input, kind, signal);
  const max = kind === 'cover' ? 8 * 1024 * 1024 : 150 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new AppError('源文件过大，当前版本最多支持 150 MB 音轨和 8 MB 封面。', 413);
  }
  if (!response.body) throw new AppError('素材为空。', 502);
  let bytes = 0;
  const limiter = new Transform({ transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    callback(bytes > max ? new AppError('源文件超出大小限制。', 413) : null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body as never), limiter, createWriteStream(path), { signal });
  if (bytes < 100) throw new AppError('素材下载不完整。', 502);
}
