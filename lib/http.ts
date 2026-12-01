import { timingSafeEqual } from 'node:crypto';
import { AppError } from './model';
import { limitedBytes } from './network';

export function checkAccess(request: Request) {
  const origin = request.headers.get('origin');
  // Next.js 开发服务器可能将 request.url 重建为 localhost，浏览器实际访问的是 127.0.0.1。
  const host = request.headers.get('host') || new URL(request.url).host;
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && new URL(origin).host !== host)) {
    throw new AppError('请从应用页面发起请求。', 403);
  }
  const password = process.env.APP_PASSWORD;
  if (process.env.VERCEL && !password) throw new AppError('部署后请先设置 APP_PASSWORD 环境变量。', 503);
  if (password) {
    const actual = Buffer.from(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    const expected = Buffer.from(password);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new AppError('访问口令不正确。', 401);
  }
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  checkAccess(request);
  if (!request.headers.get('content-type')?.includes('application/json')) throw new AppError('请求格式应为 JSON。', 415);
  if (Number(request.headers.get('content-length')) > 8192) throw new AppError('请求内容过长。', 413);
  const bytes = await limitedBytes(new Response(request.body), 8192);
  try {
    const result = JSON.parse(bytes.toString());
    if (!result || Array.isArray(result) || typeof result !== 'object') throw new Error();
    return result;
  } catch { throw new AppError('请求内容不正确。'); }
}

export function errorResponse(error: unknown) {
  const isAbort = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
  const message = error instanceof AppError ? error.message : isAbort ? '处理超时或已取消，请重试或缩短片段。' : '处理失败，请检查网络连接后重试。';
  return Response.json({ error: message }, { status: error instanceof AppError ? error.status : isAbort ? 504 : 502,
    headers: { 'Cache-Control': 'no-store' } });
}
