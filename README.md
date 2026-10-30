# kakuyomub2-genshin（GenshinUI 美化版）

カクヨム／成为小说家（小説家になろう）小说解析、下载与日语朗读工具 —— 基于 **Vue 3 + Vite + [GenshinUI](https://shi-zhong.github.io/genshin-ui-docs/)**（原神风格 UI 组件库）的美化版。

保留 [kakuyomub2-web](../kakuyomub2-web/)（纯前端零构建版）的全部功能，界面用 GenshinUI 组件重写：按钮、下拉、开关、弹窗、消息提示均为原神风格。

## 功能

| 功能 | 说明 |
|------|------|
| 在线抓取 | 输入作品／章节 URL、カクヨム ID 或成为小说家 N 码，抓取元数据、分页章节树与正文 |
| 章节树 | 扁平 / 树状 / 混合三种目录结构，递归组件展示 |
| 朗读播放 | edge-tts（ななみ/けいた）+ 语速/音调/倍速/音量 |
| 单话 MP3 | 任何浏览器都可保存到"下载"文件夹 |
| 批量 MP3 | 全部话合成后打包 ZIP 下载 |
| EPUB | 客户端生成 EPUB3 |
| 浏览器语音 | 无本地服务时非 Edge 自动降级 Web Speech API |
| 本地缓存 | IndexedDB 缓存目录与正文；按作品分别保存阅读章节，后台更新目录保留当前选择和播放 |

## 使用

**推荐：本地中转模式（推荐，任何浏览器/手机都能放 MP3）**

```bash
# 方式一：双击「启动网页.bat」（自动安装依赖、构建并启动本地服务）
# 方式二：手动
npm install
npm run build
npm run serve      # 启动 http://localhost:5174
```

- 本机访问：`http://localhost:5174`
- 手机同网访问：`http://<本机局域网IP>:5174`
- 该模式下：抓取由本地服务**直连 kakuyomu**（无需免费公共代理、无 CORS 限制）；MP3 由本地服务以正确 UA 合成（**不再要求 Edge，Chrome/Firefox/手机均可播放与导出**）

**备选：纯前端模式**（需要 Microsoft Edge 143+，走公共代理）

```bash
npm run dev        # 开发，浏览器访问 http://localhost:5173
npm run preview    # 预览构建产物
```

重新解析章节链接时打开链接指定的章节；输入作品链接或刷新阅读页时，恢复该作品最后选择的章节。缓存目录会在后台更新，不重新选章或中断播放。

## Gemini 声线与个人 API Key

点击 maliya →「API 与连接设置」，将语音服务切换为 Gemini：

1. 填写你自己的 API Key。密钥只保存在当前标签页的会话存储中，不写入本项目、服务器或浏览器的长期设置。
2. 默认使用 Google 官方 `https://generativelanguage.googleapis.com/v1beta` 和 `gemini-3.8-flash-tts`。也可填写支持 Gemini `generateContent` 协议的 HTTPS 中转地址及其模型名称；服务必须允许浏览器跨域请求。接口格式选择「新版 TTS」；使用 3.1 / 2.5 或旧兼容中转时选择「经典格式」。仅支持 OpenAI 聊天接口的中转不能直接用于语音。
3. 从 30 个预制声线中选择，按需填写朗读风格，点击「试听声线」，确认后保存。试听和正文合成都调用你自己的 API 配额。
4. 点击章节或播放按钮开始合成。长章按句段拆分请求，完成后播放；可在合成中点「停止合成」。声线或服务切换不会自动重新调用 Gemini，需点击播放。

Gemini 生成和导出的是 **WAV**，Edge 仍生成 **MP3**；批量下载的 ZIP 内文件扩展名也随服务变化。语速/音调参数用于 Edge，Gemini 可用朗读风格与播放倍速调整。Gemini 请求直接发送至你选择的服务地址，不经过本站的抓取中转。网络、Key、权限或余额问题会显示具体错误，不会悄悄换成其他声线。

Google 官方目前的专用语音模型为 Gemini 3.8 TTS；`gemini-4-argon` 不是本项目的语音默认模型。接口与声线依据 [Google TTS 文档](https://ai.google.dev/gemini-api/docs/generate-content/speech-generation)。

## 免服务器部署（直接得到一个网址）

没有服务器也能上线，用免费 Node 托管平台从 GitHub 一键部署（自带 HTTPS 网址，手机/任何浏览器都能放 MP3）：

**方案一：Render.com（推荐，免费）**

1. 注册 https://render.com （GitHub 账号登录）
2. Dashboard → **New → Blueprint** → 选择仓库 `m2004x1111-sys/genshinkaku`
3. 它读取仓库里的 `render.yaml` 自动创建服务，点 **Apply** 部署
4. 几分钟后得到网址：`https://genshinkaku.onrender.com`
5. 自检：`https://genshinkaku.onrender.com/api/ping` 返回 `ok`；打开首页徽标显示「本地中转 · 全浏览器可放 MP3」

> 免费版说明：15 分钟无人访问会休眠，再次打开需等待 30~60 秒冷启动（个人使用可接受）。

**方案二：Railway.app（备选）**

1. 注册 https://railway.app → **New Project → Deploy from GitHub** → 选 `genshinkaku`
2. 仓库已有 `railway.json`（构建 `npm install && npm run build`，启动 `node server.js`）
3. 部署完成后设置 → Networking → 生成域名

注意：
- 这些平台部署在海外机房，**服务器端能访问 kakuyomu.jp 和微软语音服务**（中转由平台机房直连，不受你本地网络限制）
- 你在国内访问 `onrender.com`/`up.railway.app` 域名可能偏慢或被墙，若打不开请换平台或改用服务器部署
- 若需要稳定国内访问，建议之后用腾讯云香港/海外区服务器跑 `server.js`

## 部署到服务器（重要）

**要保证手机/其他浏览器能放 MP3，服务器上必须运行 `server.js`（Node），不能只挂静态文件。**

> 只上传 `dist/` 到 nginx/GitHub Pages/Netlify 等静态托管时，应用探测不到 `/api/ping`，会回退到纯前端模式——此时只有 Edge 能合成 MP3，其他浏览器显示"无 MP3"。中转模式必须由 Node 进程提供抓取与合成接口。

```bash
# 在服务器上（需已安装 Node.js 18+）
git clone https://github.com/m2004x1111-sys/genshinkaku.git
cd genshinkaku
npm install
npm run build
npm run serve          # 监听 0.0.0.0:5174

# 防火墙放行 5174 端口；域名可用 nginx 反代到 127.0.0.1:5174
```

**部署后自检**：浏览器打开 `http://<服务器地址>:5174/api/ping` —— 返回 `ok` 即中转模式生效，应用徽标会显示「本地中转 · 全浏览器可放 MP3」。若打不开或 404，说明 server.js 没在运行或端口没放行。

注意事项：
- 服务器需能访问 kakuyomu.jp 和微软语音服务（若服务器所在区域被墙，需在服务器上配好出口网络）
- 反向代理时请把 `/api/*` 也转发到 server.js，并保持同一域名/端口，否则探测不到中转

## 技术要点

- **GenshinUI**：全局注册，组件带 `G` 前缀（`<GButton>` `<GSelect>` `<GSwitch>` `<GModal>`）；`Message` 用于消息提示
- **本地中转服务器（server.js）**：静态托管 + `/api/proxy`（服务器端直连抓取）+ `/api/tts`（服务器端 edge-tts 流式合成）；浏览器检测到 `/api/ping` 即自动切换中转模式
- **edge-tts**：纯 JS 复刻 WebSocket 协议（Sec-MS-GEC v2 令牌 / SSML / `Path:audio` 解析）；浏览器与后端共用 `src/lib/tts-auth.js`。中转模式由服务器设置请求头，兼容其他浏览器。鉴权代码的来源与许可证见 `THIRD_PARTY_NOTICES.md`。
- **抓取**：解析 `__NEXT_DATA__` 的 Apollo State → 章节树；中转优先，公共代理（r.jina.ai/allorigins/corsproxy）自动回退 + 重试，设置里可配自建代理
- **ZIP/EPUB**：自写最小 ZIP 写入器（STORED + CRC32），零额外依赖

## 目录结构

```
kakuyomub2-genshin/
├── index.html
├── package.json
├── vite.config.js
├── server.js               # 本地中转服务器（静态 + /api/proxy + /api/tts）
├── 启动网页.bat            # 一键构建并启动本地服务
└── src/
    ├── main.js              # Vue 入口 + GenshinUI 引入
    ├── style.css            # 全局样式（原神风深色背景）
    ├── App.vue              # 主界面（头部/章节树/播放器/批量/设置/加载）
    ├── components/
    │   └── ChapterNode.vue  # 递归章节树
    └── lib/                 # 业务逻辑（ES 模块）
        ├── config.js        # 代理/音色/语速配置
        ├── util.js          # SHA-256、字节切分、转义
        ├── relay.js         # 本地中转模式检测
        ├── proxy.js         # 抓取（中转优先 + CORS 代理回退）
        ├── storage.js       # IndexedDB 缓存
        ├── kakuyomu.js      # 章节树解析 + 正文提取
        ├── edge-tts.js      # TTS（中转流式 / 浏览器 WS）
        ├── zip.js           # 最小 ZIP 写入器
        ├── epub.js          # EPUB 生成
        └── player.js        # 播放控制（Edge 流式 + 完整音频定位 + 语音回退）
```

## 常见问题

开发验证：`npm test` 运行离线回归测试（测试中的 WebSocket 模拟需要 Node.js 22.15+）；`npm run build` 检查前端构建。生产云函数仍兼容 Node.js 20。

- **支持的小说链接**：カクヨム（`kakuyomu.jp/works/作品ID` 和章节链接）以及成为小说家／小説家になろう（`ncode.syosetu.com/n码/`、`ncode.syosetu.com/n码/章节编号/`、作品信息页）。也可直接输入カクヨム数字 ID 或 `N2267BE` 这样的 N 码。章节链接会直接定位到对应章节；成为小说家的分页目录会逐页读取并显示进度，也支持短篇和旧版页面。正文不包含前言、后记和导航，朗读去除注音，EPUB 保留注音。缓存按站点及作品隔离，朗读、自动下一话及导出功能共用原有界面。目前仅支持这两个站点的公开作品，其他网站链接会明确提示。
- **已有部署更新新站点支持**：需要同时更新前端和中转后端。本地 Node 托管需重启 `server.js`；EdgeOne 需更新 `cloud-functions/` 及其引用的 `src/lib/` 模块。仅替换前端无法让旧中转访问新站点。

- **maliya 阅读桌宠与设置入口**：复用用户确认的 maliya 原始动作素材，常驻首页和阅读页。点击人物或她的「设置」按钮，可打开声音与播放、API 与连接设置、下载与导出菜单；原来的首页齿轮和底部调音、更多入口已合并到人物菜单。桌宠没有关闭或隐藏开关，旧版隐藏偏好不再生效。宽屏在右侧显示，窄屏、低窗口及目录/设置打开时改为顶部迷你形态，始终保留设置入口。支持挥手、双击跳跃、视线跟随和宽屏上下拖动；朗读时陪读、加载时等待。页面后台和系统要求减少动态效果时停止动画。桌宠提示为本地固定文案，无额外 AI 调用。素材来源见 `src/assets/companion/README.md`。

- **双层播放进度**：Edge 在浏览器支持 MP3 MediaSource 时边接收边播放；半透明浅色层表示实际已缓冲范围，金色层表示播放位置。流式阶段使用按正文估算的整话时长（标注「约」），不以不断增长的缓冲时长反复缩放；若超出估算则分档延长，完成后切换为准确时长。已缓冲部分可点击/拖动定位，未缓冲部分会限制到最近可播放位置；左右方向键快退/快进 10 秒。暂停仍会继续缓冲，整话完成后保留播放位置和暂停状态。不支持 MSE 的浏览器及 Gemini 仍在完整音频准备后播放。
- **进度条界面**：独立的 `src/components/AudioTimeline.vue` 参考 [Plyr](https://github.com/sampotts/plyr) 的缓冲与播放叠层设计，配有悬浮时间提示、键盘操作与触屏拖动；未引入播放器依赖。支持减少动态效果的系统设置。

- **页面能打开但 MP3 偶尔失败或无声**：旧的 Sec-MS-GEC v1 协议会被微软返回 HTTP 403；本版本已升级到 v2。需要重新部署前端和 `cloud-functions/`（Node 托管则重新部署 `server.js` 及源文件），再刷新页面。中转检测首次失败后会在后续操作中重新检测，语音接口也会保留真实错误详情。源码修复不会自动更新已部署的网站。
- **抓取失败/超时**：建议用「启动网页.bat」走本地中转模式（服务器直连 kakuyomu）。纯前端模式则点击 maliya →「API 与连接设置」→「测试代理」，或填写自建代理模板
- **手机放不了/非 Edge 无声音**：请用「启动网页.bat」启动本地服务后，手机访问 `http://<本机IP>:5174`（中转模式任意浏览器均可放 MP3）；纯前端模式才要求 Edge
- **必须挂代理才能访问卡古ヨム**：这是网络层面的限制（卡古ヨム在你网络不可达）。本地中转模式在你网络可达 kakuyomu 时即可直连，不再依赖第三方公共代理
- **首次启动慢**：`npm install` 需下载依赖
