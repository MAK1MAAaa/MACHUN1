<p align="center">
  <img src="src/assets/brand/machun1-logo.png" width="88" alt="">
</p>

<h1 align="center">MACHUN1</h1>

<p align="center">
  中二节奏国服与 CHUNITHM 日服的本地成绩工作台<br>
  在浏览器或 iPhone 上查歌、同步成绩、离线看谱，导出 B30 和 B50。
</p>

<p align="center">
  <a href="https://github.com/MAK1MAAaa/MACHUN1/releases/latest"><strong>下载 iPhone 版</strong></a> ·
  <a href="#quick-start">快速开始</a> ·
  <a href="#regional-stats">OP 与达成率</a> ·
  <a href="#score-tolerance">容错计算</a> ·
  <a href="#chart-preview">离线看谱</a> ·
  <a href="#playback">播放设置</a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="https://github.com/MAK1MAAaa/MACHUN1/releases">更新记录</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

**v1.0.12** · 一次落雪同步或文件导入即可更新国服和日服。网页与 iPhone 均内置 1,727 张曲绘和 63 张称号牌面，首次启动自动解压。分表和定数表优先导出 WebP。

![国服 BEST 30 桌面预览，展示单曲成绩、Rating 和五种分表导出选项](docs/previews/desktop-b30.png)

<a id="quick-start"></a>

## 快速开始

### iPhone

从 [GitHub Releases](https://github.com/MAK1MAAaa/MACHUN1/releases/latest) 下载文件名含 **`chart-preview`** 的 IPA，适用于 **iOS 17 及以上**。安装包未签名，需要自行签名后安装。主屏幕名称为 `machun1`。也可以在 Mac 上[使用 Xcode 构建](docs/local.md#ios-build)。

升级前请先[备份日服数据](docs/local.md#restore-data)，并保留国服落雪成绩文件或确认可以重新同步。首次打开时，曲绘和称号会从安装包恢复，无需另行下载。

### 本机网页

准备 Git、Node.js 24.x 和 pnpm 10.15.0。

```bash
git clone https://github.com/MAK1MAAaa/MACHUN1.git
cd MACHUN1
pnpm install --frozen-lockfile
pnpm start
```

打开 [127.0.0.1:4399](http://127.0.0.1:4399/)。服务仅监听本机，按 `Ctrl+C` 停止。[端口与数据目录配置](docs/local.md)

首次启动后，曲绘和称号位于项目根目录的 [`.cache/images/`](docs/local.md#image-cache)。源码仓库不含原始 C2S 文件或谱面预览包。网页版如需看谱，可使用已获授权的谱面文件，按[本地谱面构建指南](docs/local.md#chart-preview)生成预览包。

### 导入第一份成绩

从任一区服打开「设置 → 成绩来源」，找到 **落雪 · 双服**。在线同步时，填写个人 API Token，点「保存 Token」再点「同步成绩」。已有成绩文件时，可直接点「选择落雪 CSV / JSON」。两服各自保存最高分和达成标记，按本服曲库和定数计算 Rating。

| 更新范围 | 账号同步 | 文件与手动录入 |
| --- | --- | --- |
| 国服和日服 | 落雪个人 API Token | 落雪 CSV / JSON |
| 仅日服 | MuNET、Rin服、大饼（OtoGame） | 对应来源的 JSON，也可在日服手动录入、修改和删除成绩 |

日服来源需要网页登录时，iPhone 登录后点「确认绑定」。网页版使用本机 Chrome 或通过 `pnpm browser:install` 安装的 Chromium。大饼支持增量同步全部成绩，也可单独同步 B50。[各来源的权限和同步步骤](docs/usage.md#sync)

<details>
  <summary>查看两服共用的设置页</summary>
  <img src="docs/previews/desktop-settings.png" alt="设置页左侧为日服备份和导出昵称，右侧为四个成绩来源。落雪标有双服。">
</details>

### 日服备份与 MuNET 导出

从任意区服打开「设置 → 日服数据」，按用途选择导出方式。

| 用途 | 选择 | 包含的数据 |
| --- | --- | --- |
| 换机、重装或在网页与 iPhone 间迁移 | [导出备份](docs/local.md#restore-data) | 日服成绩、达成标记、个人别名、同步时间和大饼的续读位置 |
| 将歌曲成绩合入已有的 MuNET 存档 | [导出 MuNET 歌曲数据](docs/usage.md#导出到-munet) | 各谱面的本地最高分和可转换的达成标记，保存为 `machun1-munet-scores.json` |

**导入备份和清除数据只影响日服的成绩、个人别名和同步记录。** 国服数据、本机绑定和日服导出昵称保留。备份不含 Token 或网页登录会话，新设备需要重新绑定。MuNET 导出文件不含完整游玩历史，不能用来恢复工作台。

## 界面预览

| 全部成绩 | 定数表 | 称号进度 |
| :---: | :---: | :---: |
| ![日服成绩按 Rating 排序，展开 ULT 谱面的分数与达成标记](docs/previews/mobile-records-expanded.png) | ![日服 14.0 定数的分数达成和完成情况](docs/previews/mobile-constants.png) | ![日服 PARADISE 的 TRIBUTE 达成进度与分差](docs/previews/mobile-titles.png) |

无需导入成绩即可查歌、计算容错，或查看已安装的谱面。桌面使用顶部导航，手机使用底部导航。切换区服后保留当前页面和可用的筛选条件。截图使用演示成绩。分表和定数表默认导出 WebP，浏览器不支持 WebP 编码时自动使用 PNG。

- **BEST 30** 可[导出图片](docs/usage.md#图片导出)，包括 B30、AJ B30、B30 + 候选 20 和 B50。B50 按当前区服的版本选取旧曲 30 张和新曲 20 张。国服还可导出 OP 贡献最高的 30 首歌。国服分表使用落雪昵称，日服可在设置中自定义导出昵称。
- **全部成绩** 支持按曲名、别名或 ID 搜索，按分数或 Rating 排序。手机上点成绩行可查看到下一评级的分差和 Rating 增量。成绩、容错表、OP 和达成率列表都可连续滚动，曲绘按需加载。
- **定数表** 按每档定数分别统计分数评级和完成情况。悬停查看各档张数，点击或轻触可固定浮窗。导出时可只显示曲绘，也可叠加成绩和达成标记。
- **称号** 默认按进度分组，先列出最接近目标的谱面。未游玩谱面按定数从高到低排列，已达成内容始终展开。点「改为按等级分组」可切换视图。

<a id="regional-stats"></a>

## OP 与达成率

两服都提供「OP」和「达成率」入口。切换区服后停留在当前页面，按目标区服的曲库、定数和个人成绩重新统计。

<p align="center">
  <img src="docs/previews/mobile-op.png" width="38%" alt="国服 OVER POWER 汇总与各曲贡献">
  <img src="docs/previews/mobile-rates.png" width="38%" alt="日服达成率排行与谱面筛选">
</p>

**OVER POWER**　按版本、分类或等级筛选，常规谱和 ULT 合并统计，每首歌只计入范围内最高的一张。把「当前 OP」切换为「可提升」，查看哪些歌还有提分空间，点歌名试算目标分数和连击标记对 OP 的影响。试算不会改写成绩。[查看计算规则](docs/usage.md#over-power)

**达成率**　按难度、等级或定数比较 SS+、SSS、SSS+ 和 AJ 的达成率，查看中位数、个人进度和距目标的分差。已有成绩时，还能看到超过半数玩家达成、自己仍未达标的谱面。点曲名查看达成人数，点曲绘打开歌曲详情。两服排行共用 2026 年 12 月 16 日保存的 [chunirec MAT 样本](src/data/chunirec/rates.json)，可离线查看。无样本的谱面列在末尾，不计入排名和中位数。

<a id="score-tolerance"></a>

## SSS 和 SSS+ 容错计算

在「全部成绩」打开「容错表」，可搜索、筛选并对比当前区服的红谱（EXP）、紫谱（MAS）和黑谱（ULT）。点选一张谱面，或在歌曲详情中点「容错」，即可查看达到 **SSS（1,007,500）** 和 **SSS+（1,009,000）** 最多允许的 ATTACK（ATK）次数。无需导入成绩或安装谱面包。

| 容错表 | AJ 区间 | 指定小 J |
| :---: | :---: | :---: |
| ![对比 Unwelcome School 的红、紫、黑谱](docs/previews/mobile-tolerance.png) | ![黑谱按 AJ 参考分预留 22 至 65 个小 J](docs/previews/mobile-tolerance-aj.png) | ![预留 40 个小 J 后的 ATK 上限](docs/previews/mobile-tolerance-custom.png) |

「AJ 区间」按 1,009,700–1,009,900 的参考分估算小 J（JUSTICE）数量，给出 ATK 上限范围。切换到「指定小 J」可输入具体数量，查看对应的 ATK 上限。两种方式均假设没有 MISS。

例如《Unwelcome School》ULT 有 2,173 个判定。预留 40 个小 J 后，AJ 参考分为 1,009,815，保住 SSS 最多允许 9 个 ATK，保住 SSS+ 最多允许 3 个 ATK。

按区服分别统计，国服 2,947 张、日服 3,547 张 EXP、MAS 和 ULT 谱面均已收录物量，共 6,494 张。同一谱面在两服各计一次。

<a id="chart-preview"></a>

## 离线谱面预览

在「全部成绩」中搜索歌曲。桌面端点曲名或曲绘，手机端点左侧曲绘，进入详情后选择对应难度的「谱面」。手机端也可点成绩行展开，直接点「谱面预览」。只有当前区服和本地预览包都收录的谱面才可打开。

**含谱面版 IPA** 内置截至日服 MATE 的 **3,536 张谱面**，其中 EXP 1,711 张、MAS 1,711 张、ULT 114 张。两服共用这份数据，暂不含 MATE PLUS 新增谱面及歌曲音频。涉及特殊距离效果（DCM）的 17 张谱面仍可预览，但未模拟该效果。

静态谱顶部的 **BPM** 和 **变速** 分别控制两类提示。默认关闭，点一下变蓝，显示数值和变化位置。再点一下变黄，播放时额外显示方向箭头和光效。第三次点击关闭。关闭提示时仍按原谱变速播放。

### 静态读谱

预览从第 0 小节开始。拖动节奏条或输入小节号定位，双指缩放谱面，点按音符查看类型、时间和轨道。下图是 *macrocosmos* 的 MASTER 谱面，第 83 小节右侧标有「停止」。

![macrocosmos MASTER 静态预览，左侧显示音符间隔，右侧显示 BPM 和滚速，节奏条下方标出变速区间](docs/previews/chart-static.png)

- **节奏** 在左侧标出 `1/4`、`1/16` 等相邻音符间隔，仅在静态读谱时显示。
- **BPM** 在右侧标出变化点。节奏条上方的绿色短线对应这些位置。
- **变速** 在右侧标出滚速倍率。节奏条下方用橙色标出加速段、蓝色标出减速段、红色标出停止或倒退段。
- **镜像** 左右翻转谱面，静态和播放时都可用，也可按 `M` 切换。

<a id="playback"></a>

### 动态播放

![Forsaken Tale EXP 的三连 AIR 和桌面播放设置](docs/previews/chart-player.png)

点底部「节奏」右侧的播放图标，从选中的小节开始播放。点按画面可暂停或继续，播放到最后一次判定时自动停止。切回静态读谱时，金色横线和下方概览的竖线标出当前位置。缩放或改变窗口大小后仍可从同一拍继续。

点 **播放设置** 可边看谱边调整。桌面和手机横屏在右侧展开，手机竖屏在播放控制下方展开。点「收起」、再点一次「播放设置」或按 Esc 都能收起面板，播放位置和暂停状态保持不变。点右下角的全屏按钮放大画面，移动鼠标或点按画面可唤出控制栏。

- **流速** 和 **挡板** 都能拖动滑条或用两端按钮逐档调整。流速默认 8.00，选中滑条后可按 Page Up 或 Page Down 调整 1 速。挡板默认关闭，15 档保留判定线和 AIR，16 档只保留 AIR。
- **轨道等分** 默认 4 等分，也可选关、2、8 或 16 等分。画面固定为 16∶9。
- **背景亮度** 从 0 到 −5 共六档，默认 0。点选图标可逐级压暗轨道底色，−5 为纯黑。
- **BPM 提示** 和 **变速提示** 默认关闭，可在「更多播放设置」里单独开启。开关提示不改变谱面运动模式。
- **重置** 恢复流速、镜像、轨道等分、背景亮度、挡板和 AIR 高度的默认值，同时关闭两类提示，保留当前谱面运动模式。
- 轨道、提示、谱面运动和 AIR 高度偏好保存在本机，同源窗口共享。播放位置、倍速和镜像只在当前预览中保留。

#### AIR 高度

「更多播放设置」里的 **AIR 高度** 默认开启。UP 和 DOWN 箭头上方会显示方向拖尾和短竖线。长轨起点过线后，空中轨迹保持谱面指定的高度，竖线变淡并随判定位置移动，延伸至画面底部。关闭后可沿着地面查看轨迹，箭头和长轨起点的形状、落点保持不变。

箭头宽度随对应音符和远近透视缩放。接在 SLIDE 尾部的直向上箭头使用与尾部同宽的绿色底座，TAP 和 EX 保留各自的键色。

表演线使用谱面指定的颜色，黑线两侧带有浅色描边，在纯黑轨道上也能辨认。表演线不计入音符数，也不会延长播放时间。

#### BPM 与变速

「原谱变速」默认开启，保留谱面中的加速、减速、停止和倒退。「恒速练习」按匀速滚动，音符判定时间不变。两种模式均可单独开启 BPM 和变速提示。开启特效提示后，可通过画面两侧的箭头辨认变化方向。

| 观察位置 | 上升 | 下降 |
| --- | --- | --- |
| 左侧 BPM | 粉色上箭头 | 紫色下箭头 |
| 右侧滚速 | 橙色上箭头 | 青色下箭头 |

调低「播放倍速」可以慢放练习。「流速」控制音符提前出现的时间，不改变判定时间。开启系统的「减少动态效果」后，特效档只保留方向提示。

<details>
  <summary>查看手机上的静态读谱和播放设置</summary>
  <p align="center">
    <img src="docs/previews/mobile-chart-static.png" width="38%" alt="手机上的 ANU 静态谱面，节奏条上下分别标记 BPM 和滚速变化">
    <img src="docs/previews/mobile-chart-player.png" width="38%" alt="手机竖屏下的 Forsaken Tale 播放设置">
  </p>
</details>

## 曲库与数据

| 区服 | 游戏版本 | 收录截止日 | 曲目 | 谱面 |
| --- | --- | --- | ---: | ---: |
| [国服](src/data/cn/catalog-sources.json) | 中二节奏 2027 | 2026.12.10 | 1,428 | 5,803 |
| [日服](src/data/jp/catalog-sources.json) | CHUNITHM MATE PLUS | 2026.12.24 | 1,716 | 6,979 |

根据 2026 年 12 月 31 日的 [ChuniSupport 核对记录](src/data/jp/catalog-sources.json)，日服有 6,324 张谱面已确认定数，655 张沿用上版定数。《言ノ葉遊戯》MASTER 的定数已补为 12.2。

- 两服共用[内置曲绘和称号牌面](docs/usage.md#cover-cache)，首次启动自动解压，离线也能浏览和导出图片。成绩与个人别名按区服分开保存。
- 网页版使用本机 SQLite，默认目录为 `.machun.local/` 和 `.machun.local/jp/`。iPhone 在应用沙箱中独立保存数据，落雪 Token 存放在 Keychain。

## 开发

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动开发环境，网页端口 4399，API 端口 4398 |
| `pnpm test` | 运行逻辑和 SQLite 集成测试 |
| `pnpm build` | 执行 TypeScript 检查并构建网页 |
| `pnpm test:browser` | 构建网页并运行 Playwright 回归测试 |
| `pnpm ios:ipa` | 在安装了 Xcode 的 Mac 上构建 iPhone 安装包，默认不含谱面 |
| `MACHUN_CHART_PREVIEW=1 pnpm ios:ipa` | 将[已生成的本地谱面包](docs/local.md#chart-preview)打入 IPA |

[计算与导出规则](docs/usage.md#records) · [曲库维护](docs/usage.md#development) · [设计规范](DESIGN.md) · [常见问题](docs/usage.md#faq)

## 致谢

特别感谢 **[watagashi-uni](https://github.com/watagashi-uni)** 开源的 **[chuni-chart-rs](https://github.com/watagashi-uni/chuni-chart-rs)**。项目的 C2S 解析和谱面检查结果为 MACHUN1 核对音符类型、轨道位置和小节时间提供了参考。

感谢以下项目的维护者与贡献者。

- [落雪查分器（LXNS）](https://maimai.lxns.net/docs/api/chunithm) 提供国服曲库、定数、谱师、公共别名、称号牌面及两服个人成绩接口。
- [chuni-penguin](https://github.com/beer-psi/chuni-penguin) 及曲名整理者 lomotos10、Tukkun 提供罗马字和英文曲名参考，中文社区别名也参考了 [ChunithmUtil](https://github.com/AmethystTim/ChunithmUtil)。
- [ChuniSupport](https://docs.chunisupport.net/api/songs/) 提供日服定数、谱师、BPM 和物量资料。[OTOGE DB](https://github.com/zvuc/otoge-db) 提供日服曲库资料及两服共用的曲绘。日服 12 月 24 日新增的 3 首歌使用[官方曲绘](src/assets/README.md#乐曲封面)。
- [chunirec](https://chunirec.net/) 提供日服谱面达成率的统计样本。
- [MuNET](https://portal.mumur.net/)、[Rin服](https://portal.naominet.live/) 和[大饼（OtoGame）](https://u.otogame.net/) 为日服玩家提供成绩记录与导入来源。
- [CHUNITHM 官方](https://chunithm.sega.jp/) 提供曲目清单和配信公告。
- 感谢 React、TypeScript、Vite、Fuse.js、Playwright、Vitest 等[开源依赖](package.json)，以及 [JetBrains Mono 与 Plus Jakarta Sans](src/assets/README.md#字体) 的作者。

## 免责声明与许可

MACHUN1 是玩家独立维护的非官方工具，与 SEGA CORPORATION、华立科技及第三方成绩服务无隶属关系。Rating、分表及称号进度受曲库版本、导入数据和计算规则影响，仅供参考，实际结果以对应游戏服务为准。

请仅使用有权访问的账号和数据，遵守第三方服务规则。登录验证、接口变动或服务中断可能影响同步。请妥善保管 Token、登录会话和数据目录，分享截图、备份或问题报告前检查个人信息。

仓库自有代码采用 [Apache License 2.0](LICENSE)。游戏商标、曲绘、称号牌面、谱面及其他第三方资源归各自权利人所有，使用和分发须遵循相应授权。详见[素材与字体来源](src/assets/README.md)。

切换动画中的[区服字标](src/assets/brand/region/)由本项目绘制，配色与排版参考[国服《中二节奏 2027》公告](https://www.bilibili.com/opus/1241473035844714514)和[日服《CHUNITHM MATE PLUS》官网](https://chunithm.sega.jp/)。
