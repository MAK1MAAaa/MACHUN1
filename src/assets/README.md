# 导出品牌图片

`chunithm-mate-logo.webp` 是 SEGA 官方 CHUNITHM Mate 首页使用的原始 Logo 图片，未重新绘制或修改。

- 页面：https://chunithm.sega.jp/
- 原始资源：https://chunithm.sega.jp/storage/top/pc/top_main_logo.webp
- 定位依据：官方 `/root/root.js` 中的 `topCharacter-logo`
- SHA-256：`ecf90fb66738ee64e2fa39310f38e4b6b7207dc5cb12c2fffe76298a9e13239d`
- 版权：©SEGA。该品牌资源不属于本项目 Apache-2.0 许可的原创代码。

Logo 随应用构建，用于导出图片；导出时不请求 SEGA 网站。

## 成绩标记

`chunithm-badges/` 的 23 张 64 × 18 PNG 来自[日版 CHUNITHM-NET](https://new.chunithm-net.com/chuni-mobile/)。用于 B30 系列与 B50 卡片。文件按标记值重命名，PNG 内容保持原样。素材版权归 SEGA 或相应权利人。

官方静态目录为 `https://new.chunithm-net.com/chuni-mobile/html/mobile/images/`。

| 本地文件 | 官方文件 |
| --- | --- |
| `clear-{状态}.png` | `icon_{状态}.png`，状态为 `failed`、`clear`、`hard`、`brave`、`absolute`、`catastrophy` |
| `combo-fc.png`、`combo-aj.png`、`combo-ajc.png` | `icon_fullcombo.png`、`icon_alljustice.png`、`icon_alljusticecritical.png` |
| `rank-{评级}.png` | `icon_rank_0.png` 至 `icon_rank_13.png`，依次为 D、C、B、BB、BBB、A、AA、AAA、S、S+、SS、SS+、SSS、SSS+，本地文件名以 `plus` 表示 `+` |
