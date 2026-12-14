# 应用素材

## 分表导出

`chunithm-badges/` 中的 23 张 64 × 18 PNG 来自日版 CHUNITHM-NET，随应用构建，用于 B30 系列及 B50 的图片导出。文件按标记名称重命名，PNG 内容与上游提交一致。[CHUNITHM-NET](https://new.chunithm-net.com/chuni-mobile/) · [官方静态目录](https://new.chunithm-net.com/chuni-mobile/html/mobile/images/) · [上游提交](https://github.com/MAK1MAAaa/MACHUN1/commit/6cf6cde264b6328052c9e0245922bde11b35c73b)

| 本地文件 | CHUNITHM-NET 文件 |
| --- | --- |
| `clear-{状态}.png` | `icon_{状态}.png`，涵盖 FAILED、CLEAR、HARD、BRAVE、ABSOLUTE 和 CATASTROPHY |
| `combo-fc.png`、`combo-aj.png`、`combo-ajc.png` | `icon_fullcombo.png`、`icon_alljustice.png`、`icon_alljusticecritical.png` |
| `rank-{评级}.png` | `icon_rank_0.png` 至 `icon_rank_13.png`，依次为 D、C、B、BB、BBB、A、AA、AAA、S、S+、SS、SS+、SSS、SSS+，文件名用 `plus` 表示加号 |

## 称号牌面

`chunithm-trophies/` 收录 19 个版本的 SPIRIT、TRIBUTE、LEGEND 牌面，共 57 张 PNG。文件名保留对应的称号 ID，图片随应用构建。[落雪称号列表](https://maimai.lxns.net/api/v0/chunithm/trophy/list?version=24000) · [落雪游戏资源](https://maimai.lxns.net/docs/api/chunithm#游戏资源)

## MATE PLUS 新曲封面

`chunithm-trophies/chunisupport-jackets/` 随应用打包 27 张 ChuniSupport 提供的 WebP，使用曲绘原始文件名。日服曲库记录了对应的来源地址。[日服曲库](../data/jp/catalog.json) · [ChuniSupport](https://chunisupport.net/songs)

素材版权归 SEGA 或相应权利人。

## 字体

网页和 iPhone 使用 [Google Fonts](https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500..800&family=Plus+Jakarta+Sans:wght@500..800&display=swap) 的 JetBrains Mono v24 和 Plus Jakarta Sans v12 可变字体（字重 500–800）。[字体样式](../fonts.css) 按字符范围加载本地 WOFF2 分区。字体和 SIL Open Font License 1.1 许可文件一同打包，详见 [JetBrains Mono 许可](../../public/fonts/jetbrains-mono-OFL.txt)和 [Plus Jakarta Sans 许可](../../public/fonts/plus-jakarta-sans-OFL.txt)。
