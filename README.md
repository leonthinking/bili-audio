# 留声 · Bili Audio

在 macOS 本地运行的 B 站音频整理工具。粘贴视频链接，确认歌曲名和演唱者，下载带原视频封面和来源链接的 M4A。

源码采用 MIT 许可：[leonthinking/bili-audio](https://github.com/leonthinking/bili-audio)。既可本地运行，也可部署到 Vercel。

在线地址：[bili-audio.vercel.app](https://bili-audio.vercel.app)。在线处理需要部署者设置的访问口令。

**当前线上限制（2026-12-01）**：页面和访问口令校验已通过真实验收，但 B 站限制了 Vercel 发出的解析请求，因此当前在线版不保证可解析、下载。macOS 本地版的真实解析、完整音频导出和浏览器下载已通过验证。开源不代表已经解决云端音源访问问题。

一个 Next.js 应用，两个 POST 接口，一个 FFmpeg 依赖。没有数据库、登录账号、Docker 或额外处理服务。

## 本地使用

需要 Node.js 22 LTS 或更新版本，推荐 Node.js 24 LTS。首次准备：

```sh
git clone https://github.com/leonthinking/bili-audio.git
cd bili-audio
npm install
npm run dev
```

打开终端显示的 `http://127.0.0.1:3000`。也可以双击「启动留声.command」：自动选空闲端口，启动网页并打开默认浏览器；终端窗口需保持打开，按 Control+C 停止。

FFmpeg 随依赖安装，默认无需单独安装。若希望使用自己的版本，在 `.env.local` 设置 `FFMPEG_PATH=/opt/homebrew/bin/ffmpeg`。安装依赖需要联网，FFmpeg 包会下载对应系统的二进制文件。

## 能做什么

- 支持 BV 号、完整视频链接、带标题的分享文本及分 P 选择；暂不支持 b23.tv 短链接。
- 显示公开可用的最高 AAC 音轨；只在 AAC 编码内按实际码率比较，相同码率优先较高档位。
- 歌手默认填入视频发布者并提示用户确认，不自动认定上传者就是演唱者。
- 保留原 AAC 编码；写入标题、演唱者、原视频封面、原视频标题及来源 URL。
- 文件命名 `歌曲名 [BV号].m4a`；多 P 加 `-P序号`，避免不同分 P 混淆。
- 可选截取，支持秒数或 `时:分:秒.毫秒`；源链接的 `t` 参数自动填起点。原编码截取受音频帧边界限制，可能有毫秒级偏差。
- 检查导出文件能否完整解码，结果直接通过响应流下载；下载结束、失败或取消后清理临时目录。
- 本地单任务处理，支持取消；页面显示真实处理状态，传输阶段可显示字节进度，下载 / FFmpeg 阶段不伪造百分比。

默认只用公开接口，不读取浏览器 Cookie，不处理充电、登录专属音轨。标题中写 Hi-Res 不代表实际音源无损；此版本输出 AAC/M4A，若接口另提供无损档会提示。

当前上限：每次源音轨 150 MB、封面 8 MB、整个导出请求 240 秒。长视频超出限制时可以失败；截取目前会先下载完整音轨，不承诺只下载指定时段。文件保存在浏览器的下载目录，由浏览器决定是否出现保存对话框。

## 验证与构建

```sh
npm test
npm run build
npm run check
npm start
```

测试覆盖链接 / 时间 / 文件名、受限域名、重定向、体积限制、访问口令、并发锁、失败清理，并用真实 FFmpeg 生成小音频，验证原 AAC 数据、封面、标签和流结束清理。测试不使用私有 Cookie 或真实音乐素材。

## 代码结构

- `app/studio.tsx`：页面和浏览器下载。
- `app/api/inspect`：读取视频信息及当前分 P 的音轨。
- `app/api/export`：重新解析临时音源、导出并流式返回 M4A。
- `lib/bilibili.ts`：B 站公开接口适配。
- `lib/network.ts`：域名白名单、逐跳重定向校验、超时与体积限制。
- `lib/media.ts`：FFmpeg、临时目录、完整解码检查。

## 部署到 Vercel

本地版不需要创建云端账号。将此仓库导入 Vercel，Framework Preset 选 Next.js，Node.js 选择 24.x。设置 `APP_PASSWORD`；访问页面时输入同一口令，口令仅保留在当前页面内存。缺少口令时，云端处理接口会明确拒绝请求。源码公开与在线处理权限是两回事，口令不能提交到仓库或写入前端构建配置。

也可在项目目录运行 `vercel link`、`vercel env add APP_PASSWORD production`、`vercel --prod`。通过 Git 集成连接仓库后，后续推送 main 可自动部署。`vercel.json` 默认使用香港区域（hkg1），不保证 B 站始终允许云端 IP 访问。

路由使用 Node.js Runtime，导出 `maxDuration=300`，打包配置包含 Linux 对应的 `ffmpeg-static/ffmpeg`。临时数据写系统临时目录。结果使用流式响应，不将完整文件塞进普通 JSON 响应。

本仓库已连接 Vercel 生产项目。部署构建通过，页面返回 200，未携带访问口令的处理请求返回 401；携带正确口令的真实视频解析请求因 B 站访问限制返回 502。GitHub Actions 的 Linux / Node.js 24 测试、构建和类型检查已通过。由于解析阶段受限，尚未完成 Vercel 运行时的真实音频导出验收，不能仅凭构建成功宣称线上下载可用。

并发锁只在单实例内生效，不能作为 Vercel 多实例全局限流；对外运营前应另外做部署级访问与用量控制。

## 开源

本项目源码采用 MIT 许可。音乐、封面、临时媒体 URL、个人环境变量及凭证不属于开源发布内容。`.gitignore` 已排除音频、依赖、构建输出和环境变量。请只发布此项目目录，不要把上级工作目录中的音频和历史处理数据一并提交。

FFmpeg 和各依赖使用各自的许可证；分发 FFmpeg 二进制时需遵守其对应构建的许可证。本仓库不内置或跟踪二进制。
