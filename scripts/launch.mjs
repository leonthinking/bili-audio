import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const next = join(root, 'node_modules/next/dist/bin/next');
if (!existsSync(next)) {
  console.error('请先在此目录运行 npm install，然后再次打开「启动留声.command」。');
  process.exit(1);
}
// 使用系统分配的空闲端口，不误打开其他程序的页面。
const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const url = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [next, 'dev', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: root, stdio: 'inherit' });
let exited = false;
child.on('error', error => { console.error(error.message); process.exitCode = 1; exited = true; });
child.on('exit', code => { exited = true; process.exitCode = code ?? 0; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill('SIGTERM'));
for (let i = 0; i < 60 && !exited; i++) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    if (response.ok) {
      if (process.platform === 'darwin') execFile('/usr/bin/open', [url]);
      console.log(`留声已启动：${url}\n关闭此终端或按 Control+C 停止。`);
      break;
    }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 500));
}
