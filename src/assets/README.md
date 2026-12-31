# 应用素材

`brand/` 存放项目标志、页头波形和区服字标，`ui/` 存放列表骨架图。`public/` 由 Vite 原样复制到构建目录，字体地址保持为 `/fonts/`。

## 分表导出

分表中的评级和达成标记由 Canvas 绘制，与「全部成绩」和歌曲详情共用[标记样式](../core/scoreBadges.ts)。

## 乐曲封面

`jackets/` 收录日服 2026 年 12 月 24 日新增的 3 张官方 JPEG 曲绘，保留[官方曲目清单](https://chunithm.sega.jp/storage/json/music.json)中的文件名，随应用构建。曲绘版权归各自权利人。

| 歌曲 ID | 曲名 | 原图 |
| --- | --- | --- |
| 3189 | ムリムリ進化論 | [8c5b5ed7a627e35f.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/8c5b5ed7a627e35f.jpg) |
| 3117 | クローバー♧クラブ -C♧C- | [84b2d4c035907151.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/84b2d4c035907151.jpg) |
| 3118 | 金の聖夜霜雪に朽ちて | [2f3febe8a5cf99bf.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/2f3febe8a5cf99bf.jpg) |

## 称号牌面

`trophies/` 收录 19 个版本的 SPIRIT、TRIBUTE、LEGEND 牌面，共 57 张 PNG。文件名保留对应的称号 ID，图片随应用构建。[落雪称号列表](https://maimai.lxns.net/api/v0/chunithm/trophy/list?version=24000) · [落雪游戏资源](https://maimai.lxns.net/docs/api/chunithm#游戏资源)

素材版权归 SEGA 或相应权利人。

## 字体

网页和 iPhone 使用 [Google Fonts](https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500..800&family=Plus+Jakarta+Sans:wght@500..800&display=swap) 的 JetBrains Mono v24 和 Plus Jakarta Sans v12 可变字体（字重 500–800）。[字体样式](./fonts.css) 按字符范围加载本地 WOFF2 分区。字体和 SIL Open Font License 1.1 许可文件一同打包，详见 [JetBrains Mono 许可](public/fonts/jetbrains-mono-OFL.txt)和 [Plus Jakarta Sans 许可](public/fonts/plus-jakarta-sans-OFL.txt)。
