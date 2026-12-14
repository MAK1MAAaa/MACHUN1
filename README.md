# MACHUN1

MACHUN1 是中二节奏国服与日服的本地成绩工作台，提供成绩同步、导入、Rating 分析和图片导出，支持本机网页与 iPhone 应用 `machun1`。

## 快速开始

### 本机网页

使用 Node.js 24.x 和 pnpm 10.15.0。在项目根目录执行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm start
```

工作台仅监听本机，按 `Ctrl+C` 停止服务。[打开工作台](http://127.0.0.1:4399/) · [本机配置与数据恢复](docs/local.md)

### iPhone

`machun1` 1.0.2 支持 iOS 17 及以上。可从 GitHub Releases 下载未签名 IPA，也可在安装了 Xcode 的 Mac 上运行 `pnpm ios:ipa` 自行构建。真机安装需要签名，请自行选择适合设备的安装方式。[下载 1.0.2](https://github.com/MAK1MAAaa/MACHUN1/releases/tag/v1.0.2) · [本地构建](docs/local.md#ios-build)

## 工作台

页眉可切换国服和日服，窄屏用右下角的「导航」切换板块。两服各自保存成绩、个人别名和来源绑定，共用曲绘缓存。27 首日服 MATE PLUS 新曲的封面随应用打包。

| 板块 | 用途 |
| --- | --- |
| BEST 30 | 预览 30 个分表位置，导出 B30、AJ B30、B30 + 候选 20 或 B50 PNG。B50 按所选区服的当前版本划分新旧曲 |
| 全部成绩 | 按曲名、别名或 ID 搜索和筛选，查看各难度定数、上线日期、成绩及达成标记 |
| 定数表 | 筛选后即时查看谱面，可叠加成绩并导出当前结果 |
| 称号 | 按初出版本查看 SPIRIT、TRIBUTE、LEGEND 进度，已收录的官方牌面随应用打包 |

## 曲库版本

当前内置曲库截止 **2026 年 12 月 10 日**，国服和日服页眉均显示 `2026.12.10`。

| 区服 | 游戏版本 | 曲目 | 谱面 |
| --- | --- | ---: | ---: |
| 国服 | 中二节奏 2027 | 1,428 | 5,803 |
| 日服 | CHUNITHM MATE PLUS | 1,713 | 6,966 |

以下 4 张日服紫谱的定数仍为 ChuniSupport 暂定值。工作台保留官方等级，定数留空，暂不计入 Rating。[国服快照](src/data/catalog-sources.json) · [日服快照](src/data/jp/catalog-sources.json) · [ChuniSupport 曲库](https://chunisupport.net/songs)

| 曲目 | 官方等级 | 暂定定数 |
| --- | --- | ---: |
| Choose!!! | 11+ | 11.5 |
| sweet treasure | 12+ | 12.5 |
| からくりピエロ | 12 | 12.0 |
| 言ノ葉遊戯 | 12 | 12.0 |

## 界面预览

截图使用演示成绩。

![桌面网页的国服 BEST 30 分表](docs/previews/desktop-b30.png)

<img src="docs/previews/mobile-titles.png" width="390" alt="窄屏网页的日服称号页，显示 STAR PLUS 牌面、达成进度和悬浮导航">

## 成绩来源与本地数据

| 区服 | 同步与导入 | 本地操作 |
| --- | --- | --- |
| 国服 | 用个人 API Token 绑定落雪，或导入落雪 CSV / JSON | 下载封面、编辑个人别名 |
| 日服 | 支持落雪、MuNET、Rin服和大饼。后三个来源可网页登录绑定或导入 JSON | 下载封面、编辑个人别名、录入、修改或删除成绩，以及备份或清除成绩和个人别名 |

日服网页登录在 iPhone 上需要在登录后轻点「确认绑定」。网页版使用本机 Chrome 或 `pnpm browser:install` 安装的 Chromium。[绑定及导入步骤](docs/usage.md#sync)

**大饼（OtoGame）的「同步 B50」需要帝企鹅权限**，只读取旧曲 B30 和新曲 N20。没有该权限时，可选择「同步全部」读取游玩历史，或导入大饼 JSON 文件。

网页版默认将国服与日服数据分别保存到 `.machun.local/` 和 `.machun.local/jp/` 下的 SQLite 数据库。iPhone 独立保存应用数据，落雪 Token 由 Keychain 保存。[备份与恢复](docs/local.md#restore-data)

## 开发与文档

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动开发环境，网页端口 4399，API 端口 4398 |
| `pnpm test` | 运行逻辑和 SQLite 集成测试 |
| `pnpm build` | 运行 TypeScript 检查并构建网页 |
| `pnpm browser:install` | 安装 Chromium |
| `pnpm test:browser` | 运行工作台浏览器回归测试 |

- [使用指南](docs/usage.md) 包含 Rating、导出、称号规则与曲库维护。
- [本机运行](docs/local.md) 包含端口、数据目录、备份和 iPhone 构建。
- [设计规范](DESIGN.md) 定义当前界面、组件、响应式布局与交互状态。

## 免责声明

- **项目性质**　MACHUN1 是玩家独立维护的非官方成绩工具，与 SEGA CORPORATION、华立科技及下列第三方成绩服务无隶属关系。
- **成绩与计算**　Rating、分表和称号进度根据当前内置曲库及已导入的成绩计算，仅供参考。曲库版本、缺失数据和计算口径可能造成差异，实际成绩及称号以对应游戏服务为准。[计算与称号规则](docs/usage.md#records)
- **第三方同步**　绑定与同步受来源服务的登录验证、接口变更及服务状态影响。请使用有权访问的账号和数据，并遵守对应服务的使用规则。[成绩来源说明](docs/usage.md#sync)
- **凭据与备份**　绑定、同步和资源加载会联系相应的第三方服务。请妥善保管个人 API Token、网页登录会话和本机数据目录。分享成绩图或备份前，请确认其中的昵称及成绩适合公开。[数据存放与备份](docs/local.md#restore-data)
- **第三方素材**　CHUNITHM／中二节奏的商标、曲绘、称号牌面、评级图标及外部数据归各自权利人所有，使用时请遵循相应来源的条件。[应用素材来源](src/assets/README.md)
- **区服切换**　切换动画中的[两款字标](src/assets/region/)由本项目独立绘制，配色和排版参考[国服《中二节奏 2027》官方公告](https://www.bilibili.com/opus/1241473035844714514)和[日服《CHUNITHM Mate PLUS》官网](https://chunithm.sega.jp/)。

## 致谢

感谢这些项目的维护者和贡献者。

- **落雪查分器（LXNS）** 提供国服曲表、定数、谱师署名和公共别名，个人 API 支持两区服的成绩同步，公开资源也提供了称号牌面。[中二节奏 API 文档](https://maimai.lxns.net/docs/api/chunithm) · [游戏资源](https://maimai.lxns.net/docs/api/chunithm#游戏资源)
- **OTOGE DB** 提供日服曲库数据和两区服共用的曲绘。[CHUNITHM 曲库](https://otoge-db.net/chunithm/) · [项目仓库](https://github.com/zvuc/otoge-db)
- **ChuniSupport** 提供日服谱师署名、用于校对的谱面定数及 MATE PLUS 新曲封面。[ChuniSupport](https://chunisupport.net/) · [乐曲与谱面资料](https://docs.chunisupport.net/api/songs/)
- **CHUNITHM 官方和 CHUNITHM-NET** 提供用于核对日服曲库的官方曲目清单与配信公告，以及分表图片采用的评级和达成标记素材。[CHUNITHM 官网](https://chunithm.sega.jp/) · [素材记录](src/assets/README.md)
- **MuNET、Rin服和大饼（OtoGame）** 提供日服玩家的成绩记录，工作台可读取绑定账号的成绩或导入对应来源的文件。[MuNET](https://portal.mumur.net/) · [Rin服](https://portal.naominet.live/) · [大饼](https://u.otogame.net/)
- **React、TypeScript、Vite、Fuse.js、Playwright 和 Vitest** 支撑界面、搜索、构建与自动化测试。[项目依赖](package.json)

## 许可证

本仓库自有代码采用 Apache License 2.0。[许可证全文](LICENSE)
