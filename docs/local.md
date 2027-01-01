# 本机运行

工作台和 API 只监听本机回环地址。使用 Node.js 24.x 和 pnpm 10.15.0，在项目根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm start
```

[打开本机工作台](http://127.0.0.1:4399/)。首次访问默认进入国服。可用 [国服地址](http://127.0.0.1:4399/?region=cn) 或 [日服地址](http://127.0.0.1:4399/?region=jp) 指定区服。停止服务时，在启动终端按 **Ctrl+C**。

两服共用右上角的「设置」。在「成绩来源 → 落雪 · 双服」中保存个人 API Token 后点击「同步成绩」，或直接选择落雪 CSV / JSON 文件。两种方式都会更新两服。其他来源仅更新日服。[绑定与导入指南](usage.md#sync)

<a id="image-cache"></a>

## 首次启动与离线图片

首次启动服务时，工作台自动解压 1,727 张曲绘和 63 张称号牌面。`pnpm dev`、`pnpm start` 和 `pnpm preview` 都使用项目根目录的 `.cache/images/`。在 macOS 的 Finder 中按 `⌘⇧.` 可显示隐藏目录。

| 目录 | 内容 |
| --- | --- |
| `.cache/images/jackets/<包哈希>/` | 按歌曲 ID 命名的曲绘，如 `2652.webp` |
| `.cache/images/trophies/<包哈希>/` | 按版本和类型命名的称号，如 `x-verse-x-legend.webp` |
| `.cache/chart-preview/` | 可选的谱面索引与压缩包，需[单独生成](#chart-preview) |

开发服务读取 [`src/assets/image-packs/`](../src/assets/image-packs/)，生产和预览服务读取构建生成的 `dist/image-packs/`。只运行 `pnpm build` 会复制压缩包和索引，启动服务后才会出现解压文件。缺少图片或包版本变化时，重启服务即可重建对应缓存。修改 `MACHUN_DATA_DIR` 不会改变图片目录。

## 可选配置

在项目根目录的 `.env` 中填写配置，终端环境变量优先。修改后重启本机服务。[配置模板](../.env.example)

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `MACHUN_PORT` | `start` 为 4399，`preview` 为 4400 | 本机服务端口 |
| `MACHUN_DATA_DIR` | `.machun.local` | SQLite 与旧版迁移副本的保存位置。相对路径以项目根目录为基准 |

<a id="restore-data"></a>

## 备份与恢复

**备份网页版两个区服**时，先停止服务，再复制整个数据目录（默认 `.machun.local/`），包括根目录的国服数据库 `machun1.sqlite` 和日服数据库 `jp/machun1.sqlite`。恢复时将 `MACHUN_DATA_DIR` 指向恢复出的目录。目录中可能含有来源绑定与落雪 Token，请勿公开。图片缓存可从内置包恢复。

**迁移日服数据**时，在任一区服的「设置 → 日服数据」中点击「导出备份」，保存 `machun1-backup.json`。文件包含日服成绩、个人别名、各来源的同步时间和大饼的续读位置。导入前会显示文件中的同步记录，确认后替换以上数据。旧备份缺少续读位置时，大饼会重新读取完整历史。备份不含导出昵称、Token 或网页登录会话。

iPhone 与网页各自存储成绩。换设备时可先恢复日服备份，再用落雪同步或文件导入补齐国服成绩。此步骤也会向日服合并落雪成绩。[日服备份与来源文件](usage.md#sync)

如需合并成绩到已有的 MuNET 存档，请选择[导出 MuNET 歌曲数据](usage.md#导出到-munet)。该文件仅用于导入歌曲成绩。

### 旧数据迁移

- **已有 SQLite**。继续使用原数据目录。曲库内的旧成绩按国服定数计算，曲库外的旧记录仍保存在原数据库。
- **旧版浏览器存储**。在原浏览器打开原先的本机地址并进入国服，工作台会尝试一次性导入曲库内的落雪成绩与个人别名，并保留原副本。
- **旧版落雪绑定**。如果数据目录中已有早期版本的绑定文件，首次读取来源时会将落雪绑定迁入 SQLite。
- **两服原先各自绑定落雪**。账号相同时沿用日服凭据。账号不同时，在线同步会暂停，请在「落雪 · 双服」重新绑定要使用的账号。

## 开发与验证

```bash
pnpm dev
pnpm test
pnpm build
```

`pnpm dev` 的网页端口为 4399，API 端口为 4398。网页通过 Vite 代理访问 API。构建后可用 `pnpm preview` 在本机预览，默认端口为 4400。

浏览器验证使用 Playwright Chromium。执行 `pnpm browser:install` 后运行 `pnpm test:browser`。

<a id="chart-preview"></a>

## 本地离线谱面预览

将自备的 C2S 放在项目根目录的 `filtered_music/musicNNNN/NNNN_02.c2s`，其中 `NNNN` 是补足四位的曲目 ID，后缀 `02`、`03`、`04` 分别对应 EXP、MAS、ULT。

```bash
pnpm charts:build
pnpm dev
```

运行 `pnpm catalog:notes` 可单独校准两服曲库的物量。命令按曲目 ID 和难度读取 C2S 的 `T_JUDGE_ALL` 和五类判定数，检查合计后只更新 `notes`，保留各服定数。没有对应文件的谱面保留曲库数据。`pnpm catalog:refresh` 刷新国服时也会自动应用本地物量。

`pnpm charts:build` 按 `v0.9.0` 的日服 MATE 快照筛选谱面，排除 MATE PLUS 新增谱面。若本地缺少该标签，可运行 `node scripts/build-chart-preview.mjs --catalog /path/to/catalog.json` 指定同一快照。脚本逐张校验压缩结果，在 `.cache/chart-preview/` 生成索引 `index.json` 和分块压缩包 `charts.bin`。`audit.json` 单独记录跳过、缺失及物量差异，现有曲库保持不变。

打开歌曲详情，点击相应难度的「谱面」。仅当前区服有对应谱面且本地包中有数据时显示入口。每次打开都从第 0 小节（00:00）开始，保留首个音符前的空白小节。左右滑动翻段，上下滑动移动小节，双指缩放，点按小节编号可直接跳转。点按音符可查看类型、时间和轨道。格式参考 [chuni-chart-rs](https://github.com/watagashi-uni/chuni-chart-rs)。

点击底部「节奏」右侧的播放图标，从当前小节进入动态预览。播放画面固定为 16:9，横竖屏切换时等比缩放。点按画面可暂停或继续，拖动进度条可定位，左右键可逐小节跳转。切回静态谱面时保留位置。

点「播放设置」调整流速、镜像、挡板、轨道等分和背景亮度。默认流速 8.00、4 等分、亮度 0，挡板关闭。收起设置会保留当前播放状态和进度。

「更多播放设置」中的「AIR 高度」默认开启。普通 AIR 和 AIR HOLD 使用默认高度 5，带高度标注的轨迹按谱面数据起伏。箭头上方的拖尾和竖线可以伸到挡板前方。长轨起点过线后，只有下方的竖线变淡，空中轨迹保持原有亮度。[查看播放画面和设置](../README.md#playback)

静态视图的「节奏」开关在谱面左侧用 `1/4`、`1/16` 等分数标出相邻起音的间隔。顶部「镜像」也可用 `M` 切换，关闭预览后重置。

「BPM」和「变速」各自按灰色（关闭）、蓝色（打开）、黄色（打开特效提示）的顺序循环切换。「BPM」打开后在谱面右侧和节奏条上方标出变化点，播放时显示当前和下一段的 BPM。「变速」打开后在谱面右侧和节奏条下方标记滚速区间，播放时显示滚速变化。黄色档在播放时额外显示对应的方向箭头和光效。开启系统的「减少动态效果」后仅保留方向提示。「节奏」「BPM」和「变速」默认关闭，选择保存在本机，同源窗口共享。

播放按谱面的 BPM 和拍号计时，末次判定后立即停止。默认的「原谱变速」模拟全局和局部的加减速、停止与倒退。「恒速练习」改为匀速滚动。两种模式的判定时间相同，开关提示不会切换模式。播放倍速控制时间推进，流速调整音符提前出现的时间，挡板从轨道远端开始遮挡。[流速档位](https://info-chunithm.sega.jp/1098/)与[挡板档位](https://chunithm.org/basic/settings/)沿用常见设置。音符配色参考[官方玩法示意](https://chunithm.sega.com/play/)和[社区音符说明](https://wikiwiki.jp/chunithmwiki/ゲームシステム1)。颜色、透视、高度与下落距离为近似模拟，未包含歌曲音频和 DCM 距离效果。

开发服务器直接读取本地包。常规构建默认排除谱面。个人使用时，可运行 `MACHUN_CHART_PREVIEW=1 pnpm start` 或 `MACHUN_CHART_PREVIEW=1 pnpm ios:ipa` 将索引和压缩包加入本地构建。请勿提交原始文件，未经授权请勿分发谱面包或内含谱面的构建产物。

<a id="ios-build"></a>

## 构建 iPhone 应用

在安装了 Xcode 的 Mac 上，安装项目依赖后在项目根目录执行以下命令。v1.0.12 正式版构建号为 18，主屏幕应用名为 `machun1`，最低支持 iOS 17。

```bash
# 常规构建，默认不含谱面包
pnpm ios:ipa

# 已生成本地谱面包时，可改用此命令一同打入谱面
MACHUN_CHART_PREVIEW=1 pnpm ios:ipa
```

输出为 `release/ios/MACHUN1-CN-unsigned.ipa`。真机安装需要 Apple 签名和与 `com.mak1ma.machun1cn` 匹配的描述文件。已有 Xcode 导出配置时，可让脚本归档并导出签名包。

```bash
MACHUN_IOS_DEVELOPMENT_TEAM=YOUR_TEAM_ID \
MACHUN_IOS_EXPORT_OPTIONS=/path/to/ExportOptions.plist \
pnpm ios:ipa
```

签名包输出为 `release/ios/MACHUN1-CN.ipa`。运行 `pnpm ios:simulator` 可构建模拟器应用。

iPhone 首次启动会把图片解压到应用的 `Library/Caches/MachunImages/`。若系统清理了缓存，下次启动会从安装包恢复。成绩按区服保存在应用沙箱中，落雪 Token 存在 Keychain，网页登录会话存于应用的 WebKit 存储。同步需要联网。导入文件通过系统文件选择器读取，导出图片可在预览中保存或分享。
