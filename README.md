<p align="center">
  <img src="src/assets/machun1-logo.png" width="88" alt="">
</p>

<h1 align="center">MACHUN1</h1>

<p align="center">
  中二节奏国服与 CHUNITHM 日服的本地成绩工作台<br>
  在浏览器或 iPhone 上同步成绩、查看 Rating、预览谱面、追踪称号进度，导出 B30 和 B50。
</p>

<p align="center">
  <a href="https://github.com/MAK1MAAaa/MACHUN1/releases/latest"><strong>下载 iPhone 版</strong></a> ·
  <a href="#chart-preview">离线谱面预览</a> ·
  <a href="#quick-start">运行网页版</a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="https://github.com/MAK1MAAaa/MACHUN1/releases">更新记录</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

![国服 BEST 30 桌面预览，展示单曲成绩、Rating 和四种分表导出选项](docs/previews/desktop-b30.png)

## v1.0.5 更新

- **读谱辅助** · 静态预览可在左侧显示 `1/4`、`1/16` 等音符间隔，在右侧标出变速区间。
- **谱面播放** · 可跟随谱面模拟加速、减速、停止和倒退。优化了密集段的绘制和重叠打击特效。
- **曲目搜索** · 国服新增 2,448 条别名，日服新增 2,497 条，涵盖中文俗称、罗马字和英文名。试试用「阿列夫0」查找 *Aleph-0*，或用「Yoru ni Kakeru」查找《夜に駆ける》。
- **全部成绩** · 默认在已有成绩之后显示未游玩谱面，无需先导入成绩就能查歌、看谱。歌曲详情中的类别、版本和 BPM 分栏左对齐。

## 界面预览

| 全部成绩 | 展开单曲 | 称号进度 |
| :---: | :---: | :---: |
| ![按 Rating 排序的日服成绩](docs/previews/mobile-records.png) | ![展开一张 ULT 谱面的分数与达成标记](docs/previews/mobile-records-expanded.png) | ![日服 STAR PLUS 的 SPIRIT 达成进度](docs/previews/mobile-titles.png) |

截图使用演示成绩。手机上可以拖动圆形导航按钮，松手后自动贴边。切换国服与日服时会停留在当前页面，只有目标服缺少的筛选项会恢复默认值。

- **BEST 30** · 查看单曲和平均 Rating，导出 B30、AJ B30、B30 + 候选 20 或 B50 图片。B50 按区服当前版本划分旧曲 30 和新曲 20。
- **全部成绩** · 用曲名、别名或 ID 搜索。手机上点按曲绘展开成绩卡，再点曲名查看谱师、定数和上线日期。只想看已有成绩时，在筛选中关闭「显示未游玩谱面」。
- **定数表** · 按难度、等级、定数、分类和版本筛选。可单独导出封面，也可叠加成绩和达成标记。
- **称号** · 按版本和难度查看 SPIRIT、TRIBUTE、LEGEND 的完成进度，找出尚未达标的谱面。

<a id="chart-preview"></a>

## 离线谱面预览

在「全部成绩」中搜索歌曲，点开曲名，再点对应难度旁的「谱面预览」。只有当前区服与预览包都收录了该谱面，才会显示入口。

**含谱面版 IPA** 内置截至日服 MATE 的 **3,536 张谱面**，其中 EXP 1,711 张、MAS 1,711 张、ULT 114 张。两服共用这份数据，暂不含 MATE PLUS 新增谱面及歌曲音频。涉及特殊距离效果（DCM）的 17 张谱面仍可预览，但未模拟该效果。

### 静态读谱

预览从第 0 小节开始。可以跳转小节、缩放，或点按音符查看类型、时间和轨道。打开底部的「节奏」，谱面左侧会标出 `1/4`、`1/16` 等音符间隔。

打开「BPM」或「变速」，谱面右侧会显示对应的变化。节奏条上方用绿色短线标出 BPM 变化点，下方用橙色标出加速段、蓝色标出减速段、红色标出停止或倒退段。「镜像」可左右翻转谱面，也可以按 `M` 切换。下图中，*macrocosmos* 的第 83 小节右侧标有「停止」。

![macrocosmos MASTER 静态预览，左侧显示彩色音符间隔，右侧标出变速和停止区间](docs/previews/chart-static.png)

### 动态播放

点「播放谱面」从当前小节开始，点按画面暂停或继续。最后一次判定完成后立即停止，点「重新播放」从头开始。开启「BPM」后，画面左上角显示当前和下一段的 BPM。切回静态视图时保留位置。「节奏」仅在静态视图显示。

播放画面固定为 16:9。开启「变速」后，音符会按谱面指定的速度移动，判定时间不变。可用「流速」调整音符提前出现的时间，用「挡板」遮挡轨道远端。想放慢整段练习时，调低「播放倍速」即可。

播放时，左侧的粉色上箭头和紫色下箭头分别表示 BPM 升高和降低，右侧的橙色上箭头和青色下箭头分别表示谱面加速和减速。两类提示跟随「BPM」和「变速」开关。开启系统的「减少动态效果」后，保留方向提示，关闭全屏光效。

![Aleph-0 ULTIMA 播放画面，轨道右上角显示当前滚速倍率，右侧可调挡板和流速](docs/previews/chart-player.png)

<a id="quick-start"></a>

## 快速开始

### iPhone

从 [GitHub Releases](https://github.com/MAK1MAAaa/MACHUN1/releases/latest) 下载文件名含 **`chart-preview`** 的 IPA，安装后即可离线看谱。支持 **iOS 17 及以上**，主屏幕名称为 `machun1`。安装包未签名，请自行选择适合设备的签名和安装方式。也可以在 Mac 上[使用 Xcode 构建](docs/local.md#ios-build)。

### 本机网页

准备 Git、Node.js 24.x 和 pnpm 10.15.0。

```bash
git clone https://github.com/MAK1MAAaa/MACHUN1.git
cd MACHUN1
pnpm install --frozen-lockfile
pnpm start
```

打开 [127.0.0.1:4399](http://127.0.0.1:4399/)。服务仅监听本机，按 `Ctrl+C` 停止。[端口与数据目录配置](docs/local.md)

源码仓库不含原始 C2S 文件或预览包。网页版如需看谱，可使用已获授权的谱面文件，按[本地谱面构建指南](docs/local.md#chart-preview)生成预览包。

### 导入第一份成绩

在页眉选择区服，打开「设置 → 成绩来源」，选择绑定账号或导入文件。首次同步后回到「BEST 30」即可查看分表。

| 区服 | 账号同步 | 文件与手动录入 |
| --- | --- | --- |
| 国服 | 落雪个人 API Token | 落雪 CSV / JSON |
| 日服 | 落雪个人 API Token、MuNET、Rin服、大饼（OtoGame） | 落雪 CSV / JSON、其他来源的 JSON，也可手动录入、修改和删除成绩 |

日服网页登录在 iPhone 上完成后需点按「确认绑定」。网页版需要本机 Chrome 或通过 `pnpm browser:install` 安装的 Chromium。

**大饼的「同步 B50」需要帝企鹅权限**，仅读取旧曲 B30 和新曲 N20，保留表外成绩。没有该权限时可用「同步全部」或导入 JSON。[各来源绑定步骤](docs/usage.md#sync)

## 曲库与数据

两服曲目收录至 **2026 年 12 月 10 日**。

| 区服 | 游戏版本 | 曲目 | 谱面 |
| --- | --- | ---: | ---: |
| [国服](src/data/catalog-sources.json) | 中二节奏 2027 | 1,428 | 5,803 |
| [日服](src/data/jp/catalog-sources.json) | CHUNITHM MATE PLUS | 1,713 | 6,966 |

12 月 15 日与 [ChuniSupport](https://chunisupport.net/songs) 复核，新增确认的 150 张谱面与本地定数一致。日服仍有两张 MASTER 谱面的定数留空，暂不参与 Rating 计算。

| 曲目 | 官方等级 | 暂定值 |
| --- | --- | ---: |
| Choose!!! | 11+ | 11.5 |
| 言ノ葉遊戯 | 12 | 12.0 |

- 两服分别保存成绩、个人别名和来源绑定。浏览、导出和批量下载共用本机曲绘缓存。同步和获取未缓存的曲绘需要联网。
- 网页版使用本机 SQLite，默认目录为 `.machun.local/` 和 `.machun.local/jp/`。iPhone 在应用沙箱中独立保存数据，落雪 Token 存放在 Keychain。
- 日服支持在设置中导入和导出备份。更换设备或重装前，请先查看[备份与恢复](docs/local.md#restore-data)。

## 开发

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动开发环境，网页端口 4399，API 端口 4398 |
| `pnpm test` | 运行逻辑和 SQLite 集成测试 |
| `pnpm build` | 执行 TypeScript 检查并构建网页 |
| `pnpm test:browser` | 构建网页并运行 Playwright 回归测试 |
| `pnpm ios:ipa` | 在安装了 Xcode 的 Mac 上构建 iPhone 安装包 |

[计算与导出规则](docs/usage.md#records) · [曲库维护](docs/usage.md#development) · [设计规范](DESIGN.md) · [常见问题](docs/usage.md#faq)

## 致谢

特别感谢 **[watagashi-uni](https://github.com/watagashi-uni)** 开源的 **[chuni-chart-rs](https://github.com/watagashi-uni/chuni-chart-rs)**。项目的 C2S 解析和谱面检查结果为 MACHUN1 核对音符类型、轨道位置和小节时间提供了参考。

感谢以下项目的维护者与贡献者。

- [落雪查分器（LXNS）](https://maimai.lxns.net/docs/api/chunithm) 提供国服曲库、定数、谱师、公共别名、称号牌面及两服个人成绩接口。
- [chuni-penguin](https://github.com/beer-psi/chuni-penguin) 及曲名整理者 lomotos10、Tukkun 提供罗马字和英文曲名参考，中文社区别名也参考了 [ChunithmUtil](https://github.com/AmethystTim/ChunithmUtil)。
- [ChuniSupport](https://docs.chunisupport.net/api/songs/) 提供日服定数、谱师、BPM 和物量资料。[OTOGE DB](https://github.com/zvuc/otoge-db) 提供日服曲库资料及两服共用的曲绘。
- [MuNET](https://portal.mumur.net/)、[Rin服](https://portal.naominet.live/) 和[大饼（OtoGame）](https://u.otogame.net/) 为日服玩家提供成绩记录与导入来源。
- [CHUNITHM 官方](https://chunithm.sega.jp/) 提供曲目清单和配信公告。[CHUNITHM-NET](https://new.chunithm-net.com/chuni-mobile/) 提供分表使用的评级与达成标记素材。
- 感谢 React、TypeScript、Vite、Fuse.js、Playwright、Vitest 等[开源依赖](package.json)，以及 [JetBrains Mono 与 Plus Jakarta Sans](src/assets/README.md#字体) 的作者。

## 免责声明与许可

MACHUN1 是玩家独立维护的非官方工具，与 SEGA CORPORATION、华立科技及第三方成绩服务无隶属关系。Rating、分表及称号进度受曲库版本、导入数据和计算规则影响，仅供参考，实际结果以对应游戏服务为准。

请仅使用有权访问的账号和数据，遵守第三方服务规则。登录验证、接口变动或服务中断可能影响同步。请妥善保管 Token、登录会话和数据目录，分享截图、备份或问题报告前检查个人信息。

仓库自有代码采用 [Apache License 2.0](LICENSE)。游戏商标、曲绘、称号牌面、评级图标、谱面及其他第三方资源归各自权利人所有，使用和分发须遵循相应授权。详见[素材与字体来源](src/assets/README.md)。

切换动画中的[区服字标](src/assets/region/)由本项目绘制，配色与排版参考[国服《中二节奏 2027》公告](https://www.bilibili.com/opus/1241473035844714514)和[日服《CHUNITHM MATE PLUS》官网](https://chunithm.sega.jp/)。
