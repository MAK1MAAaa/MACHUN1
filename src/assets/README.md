# 应用素材

`brand/` 存放项目标志、页头波形和区服字标，`ui/` 存放列表骨架图。构建时只从 `public/fonts/` 复制 WOFF2 字体和 `-OFL.txt` 许可文件，字体地址保持为 `/fonts/`。

## 图片导出

分表和定数表直接读取[本机曲绘](../shared/images/jackets.ts)。分表中的评级和达成标记由 Canvas 绘制，与「全部成绩」和歌曲详情共用[标记样式](../core/score/badges.ts)。[成绩来源名称](../shared/ui/scoreSourceLabels.ts)与「全部成绩」保持一致。

[导出编码器](../features/image-export/encoder.ts)优先生成质量参数为 `0.92` 的 WebP。浏览器返回 PNG 时，预览、保存和分享都使用实际编码对应的扩展名。下文的质量 85 只适用于内置曲绘。

## 乐曲封面

[`jackets.zip`](image-packs/jackets.zip) 收录两服去重后的 1,727 张曲绘。每张为 190 × 190 的 WebP，质量 85，按曲目 ID 命名，例如 `2652.webp`。曲库仍保留原图来源地址。除下表中的 3 张[官方曲绘](https://chunithm.sega.jp/storage/json/music.json)外，曲绘来自 [OTOGE DB](https://github.com/zvuc/otoge-db)。曲绘版权归各自权利人。

| 歌曲 ID | 曲名 | 原图 |
| --- | --- | --- |
| 3189 | ムリムリ進化論 | [8c5b5ed7a627e35f.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/8c5b5ed7a627e35f.jpg) |
| 3117 | クローバー♧クラブ -C♧C- | [84b2d4c035907151.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/84b2d4c035907151.jpg) |
| 3118 | 金の聖夜霜雪に朽ちて | [2f3febe8a5cf99bf.jpg](https://new.chunithm-net.com/chuni-mobile/html/mobile/img/2f3febe8a5cf99bf.jpg) |

## 称号牌面

[`trophies.zip`](image-packs/trophies.zip) 收录 ORIGIN 至 X-VERSE-X 共 21 个版本的 SPIRIT、TRIBUTE、LEGEND 牌面，合计 63 张 608 × 74 的透明无损 WebP。文件名使用小写的 `版本名-类型.webp`，空格转为连字符，保留版本名中的连字符。初代和 PLUS 分别使用 `origin` 和 `origin-plus`。例如 `origin-plus-legend.webp`、`x-verse-x-tribute.webp`。

原图来自[落雪游戏资源](https://maimai.lxns.net/docs/api/chunithm#游戏资源)。ORIGIN 至 VERSE 的编号可查[落雪称号列表](https://maimai.lxns.net/api/v0/chunithm/trophy/list?version=24000)。后两代参照 [DeepChuni 的称号映射](https://github.com/QiMuSiiii/DeepChuni/blob/207225169c13d16a2d379f72f8d916ca83d6fa11/src/theme-assets.json)核对原图。

| 版本 | SPIRIT | TRIBUTE | LEGEND |
| --- | --- | --- | --- |
| X-VERSE | [9715](https://assets2.lxns.net/chunithm/trophy/9715.png) | [9716](https://assets2.lxns.net/chunithm/trophy/9716.png) | [9717](https://assets2.lxns.net/chunithm/trophy/9717.png) |
| X-VERSE-X | [10510](https://assets2.lxns.net/chunithm/trophy/10510.png) | [10511](https://assets2.lxns.net/chunithm/trophy/10511.png) | [10512](https://assets2.lxns.net/chunithm/trophy/10512.png) |

界面按[称号索引](image-packs/trophies.json)查找文件。未收录官方图片的版本使用文字牌面，配色与选中的称号类型一致。[文件名映射](../shared/images/trophies.ts)

素材版权归 SEGA 或相应权利人。

## 图片包维护

曲绘和称号只提交 [`image-packs/`](image-packs/) 下的两份 ZIP 和配套索引。常规构建和启动无需额外工具。构建时把原包与索引复制到 `dist/image-packs/`，首次启动时按索引校验并解压。后续启动优先复用对应哈希目录中的完整文件。

| 客户端 | 解压位置 | 实现 |
| --- | --- | --- |
| 本机网页 | `.cache/images/<类型>/<包哈希>/` | [本机服务](../../server/imagePacks.ts) |
| iPhone | `Library/Caches/MachunImages/<类型>/<包哈希>/` | [图片包读取](../../ios/MachunImagePack.swift) |

`/jackets/` 和 `/trophies/` 是运行时图片地址，无需在 `public/` 下创建同名目录。[查看本机缓存位置](../../docs/local.md#image-cache)

更新素材时，在项目根目录用 Python 3 标准库将原包解到本地编辑目录。下列两条命令会覆盖同名文件，只在开始编辑前执行。

```bash
python3 -m zipfile -e src/assets/image-packs/jackets.zip src/assets/jackets
python3 -m zipfile -e src/assets/image-packs/trophies.zip src/assets/trophies
```

转换新素材时，曲绘使用 `cwebp -q 85`，透明牌面使用 `cwebp -lossless -exact -m 6`。替换或新增 WebP 后，运行 `python3 scripts/pack-images.py`，再运行 `pnpm test`。

[打包脚本](../../scripts/pack-images.py)会同时检查两个编辑目录。曲绘文件名须覆盖两服曲目 ID 的并集，每个称号版本须包含三种类型。脚本按文件名排序并固定时间戳，生成 ZIP 和包含 SHA-256、压缩块位置及大小的 JSON。提交时一起更新对应的 ZIP 和 JSON，两个编辑目录里的 WebP 由 Git 忽略。

## 字体

网页和 iPhone 使用 [Google Fonts](https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500..800&family=Plus+Jakarta+Sans:wght@500..800&display=swap) 的 JetBrains Mono v24 和 Plus Jakarta Sans v12 可变字体（字重 500–800）。[字体样式](./fonts.css) 按字符范围加载本地 WOFF2 分区。字体和 SIL Open Font License 1.1 许可文件一同打包，详见 [JetBrains Mono 许可](public/fonts/jetbrains-mono-OFL.txt)和 [Plus Jakarta Sans 许可](public/fonts/plus-jakarta-sans-OFL.txt)。
