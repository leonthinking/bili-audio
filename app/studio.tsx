'use client';

import { useEffect, useRef, useState } from 'react';
import { fileName, parseTime, timeText, type VideoInfo } from '@/lib/model';

type Result = VideoInfo & { duration: number; audio: { kbps: number; codec: string; count: number; losslessAvailable: boolean } };
type Saved = { url: string; name: string; size: number };
function Icon({ name }: { name: 'link' | 'download' | 'check' | 'music' }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'link' ? <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/></>
      : name === 'download' ? <><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></>
      : name === 'check' ? <path d="m5 12 4 4L19 6"/>
      : <><path d="M9 18V5l12-2v13M9 8l12-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/></>}
  </svg>;
}

export default function Studio({ requiresPassword }: { requiresPassword: boolean }) {
  const [url, setUrl] = useState('');
  const [password, setPassword] = useState('');
  const [video, setVideo] = useState<Result | null>(null);
  const [title, setTitle] = useState(''), [artist, setArtist] = useState('');
  const [trim, setTrim] = useState(false), [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [busy, setBusy] = useState<'inspect' | 'export' | null>(null);
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const [saved, setSaved] = useState<Saved | null>(null);
  const [brokenCover, setBrokenCover] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const blobUrl = useRef<string | null>(null);
  useEffect(() => () => { controller.current?.abort(); if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); }, []);

  function clearSaved() {
    if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    blobUrl.current = null;
    setSaved(null);
    setStatus('');
  }
  const headers = { 'Content-Type': 'application/json', ...(password ? { Authorization: `Bearer ${password}` } : {}) };
  async function check(response: Response) {
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || '服务器暂时不可用，请重试。');
    }
  }
  async function inspect(page?: number) {
    if (busy) return;
    clearSaved(); setError(''); setBusy('inspect'); setStatus('正在读取视频与可用音轨…');
    const abort = new AbortController(); controller.current = abort;
    try {
      const response = await fetch('/api/inspect', { method: 'POST', headers, signal: abort.signal,
        body: JSON.stringify({ url, ...(page ? { page } : {}) }) });
      await check(response);
      const result = await response.json() as Result;
      setVideo(result); setBrokenCover(false);
      if (!page) { setTitle(result.suggestedTitle); setArtist(result.suggestedArtist); }
      const initialStart = page ? 0 : result.suggestedStart;
      setTrim(initialStart > 0); setStart(initialStart ? timeText(initialStart) : ''); setEnd('');
      setStatus('已找到可用音轨，确认歌曲信息后即可下载。');
    } catch (err) {
      setVideo(null); setStatus(''); setError(abort.signal.aborted ? '已取消解析。' : err instanceof Error ? err.message : '解析失败，请重试。');
    } finally { setBusy(null); }
  }

  function saveFile(item: Saved) {
    const a = document.createElement('a'); a.href = item.url; a.download = item.name;
    document.body.append(a); a.click(); a.remove();
  }
  async function exportAudio(event: React.FormEvent) {
    event.preventDefault();
    if (!video || busy) return;
    clearSaved(); setError('');
    const a = trim ? parseTime(start) ?? 0 : null, b = trim ? parseTime(end) ?? video.duration : null;
    if (trim && (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b > video.duration || b - a < 0.1)) {
      setError('请填写有效时间，如 01:20 或 80.5；起点须早于终点，并在音频时长内。'); return;
    }
    setBusy('export'); setStatus('正在下载音轨、写入封面并检查音频…');
    const abort = new AbortController(); controller.current = abort;
    try {
      const response = await fetch('/api/export', { method: 'POST', headers, signal: abort.signal,
        body: JSON.stringify({ bvid: video.bvid, page: video.selectedPage, title, artist, start: a, end: b }) });
      await check(response);
      const length = Number(response.headers.get('content-length'));
      const reader = response.body?.getReader();
      if (!reader) throw new Error('下载内容为空，请重试。');
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let received = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value); received += value.byteLength;
        setStatus(`文件已处理，正在接收${length ? ` ${Math.min(100, Math.round(received / length * 100))}%` : '…'}`);
      }
      const disposition = response.headers.get('content-disposition') ?? '';
      const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
      const name = encoded ? decodeURIComponent(encoded) : `${title} [${video.bvid}].m4a`;
      const blob = new Blob(chunks, { type: 'audio/mp4' });
      blobUrl.current = URL.createObjectURL(blob);
      const item = { url: blobUrl.current, name, size: blob.size };
      setSaved(item); setStatus('音频已就绪，已发起浏览器下载。'); saveFile(item);
    } catch (err) {
      setStatus(''); setError(abort.signal.aborted ? '已取消处理。' : err instanceof Error ? err.message : '下载失败，请重试。');
    } finally { setBusy(null); }
  }

  return <div className="shell">
    <header className="topbar"><a className="brand" href="/" aria-label="留声首页"><span className="brand-mark"><Icon name="music"/></span>留声<span className="brand-en">BILI AUDIO</span></a><span className="topnote">为你的音乐库，留一份喜欢。</span></header>
    <main>
      <section className="intro"><span className="eyebrow">FROM VIDEO TO YOUR LIBRARY</span><h1>喜欢的声音，<br className="mobile-break"/>好好收藏。</h1><p>粘贴 B 站链接，带走一份有封面、有名字的 M4A。</p></section>
      <section className="workspace" aria-label="音频提取工作台">
        <form className="link-form" onSubmit={e => { e.preventDefault(); void inspect(); }}>
          <label htmlFor="video-url">视频链接</label>
          <div className="link-row"><span className="input-icon"><Icon name="link"/></span><input id="video-url" value={url} required maxLength={2000} disabled={!!busy} placeholder="粘贴 bilibili.com/video/BV… 链接或 BV 号" autoComplete="off" onChange={e => { setUrl(e.target.value); setVideo(null); setError(''); setStatus(''); clearSaved(); }}/><button className="primary parse" disabled={!!busy || !url.trim()}>{busy === 'inspect' ? <><span className="spinner"/>解析中</> : '解析视频'}</button></div>
          {requiresPassword && <div className="password-row"><label htmlFor="password">访问口令</label><input id="password" type="password" required value={password} disabled={!!busy} onChange={e => setPassword(e.target.value)} placeholder="输入部署时设置的访问口令" autoComplete="off"/></div>}
          <p className="hint">支持完整视频与分 P 链接。带 t 参数的链接会自动填入截取起点。</p>
        </form>
        <div className="editor">
          <aside className="preview">
            <div className={'artwork ' + (video && !brokenCover ? 'has-cover' : '')}>
              {video && !brokenCover ? <img src={video.cover} alt={`${video.title}的视频封面`} referrerPolicy="no-referrer" onError={() => setBrokenCover(true)}/> : <div className="record"><div className="record-center"><Icon name="music"/></div></div>}
              <span className="format-chip">M4A</span>
            </div>
            <div className="preview-text"><span className="eyebrow">YOUR NEXT TRACK</span><h2>{video ? title || '未命名歌曲' : '下一首，听什么？'}</h2><p>{video ? artist || '待确认演唱者' : '你的现场、翻唱和循环单曲。'}</p></div>
            {video && <div className="source-info"><a href={`https://www.bilibili.com/video/${video.bvid}/?p=${video.selectedPage}`} target="_blank" rel="noreferrer">{video.title}</a><span>发布者：{video.uploader}</span><span>{video.bvid} · {timeText(video.duration)}</span></div>}
          </aside>
          <form className="details" onSubmit={exportAudio}>
            <div className="section-heading"><h2>整理这首歌</h2><span>封面与来源会自动写入</span></div>
            <fieldset disabled={!video || !!busy}>
              {video && video.pages.length > 1 && <div className="field"><label htmlFor="part">视频分 P</label><select id="part" value={video.selectedPage} onChange={e => void inspect(Number(e.target.value))}>{video.pages.map(p => <option key={p.page} value={p.page}>P{p.page} · {p.title}</option>)}</select></div>}
              <div className="field"><label htmlFor="song-title">歌曲名</label><input id="song-title" value={title} onChange={e => { setTitle(e.target.value); clearSaved(); }} placeholder="确认你想保存的歌曲名" required maxLength={160}/></div>
              <div className="field"><label htmlFor="artist">歌手 / 演唱者</label><input id="artist" value={artist} onChange={e => { setArtist(e.target.value); clearSaved(); }} placeholder="填写实际演唱者" required maxLength={160}/><p className="hint">{video ? video.artistNote : '解析后可修改，避免把发布者误记为歌手。'}</p></div>
              <div className="quality"><div><span className="quality-symbol"><Icon name="music"/></span><strong>{video ? `AAC · 约 ${video.audio.kbps} kbps` : '保留原音轨'}</strong></div><span>{video ? '最高可用 AAC' : '解析后显示音质'}</span><p>{video?.audio.losslessAvailable ? '源另有无损档；本版输出选用 AAC，避免重新编码。' : '直接封装进 M4A，不再次压缩音频。'}</p></div>
              <label className="toggle"><input type="checkbox" checked={trim} onChange={e => { setTrim(e.target.checked); clearSaved(); }}/><span>只保留一个片段</span><span className="optional">可选</span></label>
              {trim && <div className="clip"><div className="field"><label htmlFor="start">开始时间</label><input id="start" value={start} onChange={e => { setStart(e.target.value); clearSaved(); }} placeholder="00:00" inputMode="decimal"/></div><div className="field"><label htmlFor="end">结束时间</label><input id="end" value={end} onChange={e => { setEnd(e.target.value); clearSaved(); }} placeholder={video ? timeText(video.duration) : '歌曲结尾'} inputMode="decimal"/></div><p className="hint">留空代表开头 / 结尾。保留 AAC 编码，边界可能有毫秒级偏差。</p></div>}
            </fieldset>
            <div className="export-area"><div className="file-preview"><span>保存为</span><code>{video ? fileName(title || '歌曲名', video.bvid, video.selectedPage, video.pages.length) : '歌曲名 [BV号].m4a'}</code></div><button className="primary download" disabled={!video || !!busy}><Icon name="download"/>{busy === 'export' ? '正在制作 M4A…' : '制作并下载 M4A'}</button><p className="local-note">{requiresPassword ? '处理后的临时文件会自动清理。' : '在这台 Mac 上处理，保存到浏览器的下载目录。'}</p></div>
          </form>
        </div>
        {(status || error || busy) && <div className={`feedback ${error ? 'error' : saved ? 'success' : ''}`} role={error ? 'alert' : 'status'} aria-live="polite">{busy ? <span className="spinner"/> : saved ? <Icon name="check"/> : null}<span>{error || status}</span>{error && requiresPassword && <a href="https://github.com/leonthinking/bili-audio#本地使用" target="_blank" rel="noreferrer">本地版使用说明</a>}{busy && <button className="text-button" type="button" onClick={() => controller.current?.abort()}>取消</button>}{saved && !busy && <button className="text-button" type="button" onClick={() => saveFile(saved)}>再次下载 · {(saved.size / 1000000).toFixed(1)} MB</button>}</div>}
      </section>
      <footer><span>留声 Bili Audio</span><p>原音轨 · 原视频封面 · 可追溯的来源</p><span>M4A / AAC</span></footer>
    </main>
  </div>;
}
