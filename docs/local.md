# 本机运行

工作台和 API 只监听本机回环地址。使用 Node.js 24.x 和 pnpm 10.15.0，在项目根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm start
```

首次启动会创建 `.machun.local/machun1.sqlite` 并加载内置国服曲库。切换到日服后使用 `.machun.local/jp/machun1.sqlite`。停止服务时，在启动终端按 **Ctrl+C**。[打开本机工作台](http://127.0.0.1:4399/)

在右上角「设置」的「成绩来源」中填写落雪个人 API Token 并绑定。之后点击「同步成绩」即可复用绑定。[绑定与导入指南](usage.md#sync)

## 可选配置

在项目根目录的 `.env` 中填写配置，终端环境变量优先。修改后重启本机服务。[配置模板](../.env.example)

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `MACHUN_PORT` | `start` 为 4399，`preview` 为 4400 | 本机服务端口 |
| `MACHUN_DATA_DIR` | `.machun.local` | SQLite 与旧版迁移副本的保存位置。相对路径以项目根目录为基准 |

<a id="restore-data"></a>

## 备份与恢复

网页版备份应先停止服务，再复制整个数据目录。恢复时将 `MACHUN_DATA_DIR` 指向恢复出的目录。数据目录含来源绑定与落雪 Token，请妥善保管。

日服也可在「设置」中导出或导入包含成绩和个人别名的应用备份。导入会替换日服的成绩和个人别名，并在替换前要求确认。iPhone 与网页分别存储成绩，可通过日服备份或各来源的导入文件转移数据。[日服备份与来源文件](usage.md#sync)

### 旧数据迁移

- **已有 SQLite**。继续使用原数据目录。曲库内的旧成绩按国服定数计算，曲库外的旧记录仍保存在原数据库。
- **旧版浏览器存储**。在原浏览器打开原先的本机地址并进入国服，工作台会尝试一次性导入曲库内的落雪成绩与个人别名，并保留原副本。
- **旧版落雪绑定**。如果数据目录中已有早期版本的绑定文件，首次读取来源时会将落雪绑定迁入 SQLite。

## 开发与验证

```bash
pnpm dev
pnpm test
pnpm build
```

`pnpm dev` 的网页端口为 4399，API 端口为 4398。网页通过 Vite 代理访问 API。构建后可用 `pnpm preview` 在本机预览，默认端口为 4400。

浏览器验证使用 Playwright Chromium。执行 `pnpm browser:install` 后运行 `pnpm test:browser`。

<a id="ios-build"></a>

## 构建 iPhone 应用

在安装了 Xcode 的 Mac 上，安装项目依赖后在项目根目录执行以下命令。主屏幕应用名为 `machun1`，最低支持 iOS 17。

```bash
pnpm ios:ipa
```

输出为 `release/ios/MACHUN1-CN-unsigned.ipa`。真机安装需要 Apple 签名和与 `com.mak1ma.machun1cn` 匹配的描述文件。已有 Xcode 导出配置时，可让脚本归档并导出签名包。

```bash
MACHUN_IOS_DEVELOPMENT_TEAM=YOUR_TEAM_ID \
MACHUN_IOS_EXPORT_OPTIONS=/path/to/ExportOptions.plist \
pnpm ios:ipa
```

签名包输出为 `release/ios/MACHUN1-CN.ipa`。运行 `pnpm ios:simulator` 可构建模拟器应用。

iPhone 版内置两服曲库和称号牌面。成绩按区服保存在应用沙箱中，落雪 Token 存在 Keychain，网页登录会话存于应用的 WebKit 存储。同步与未缓存曲绘需要联网。导入文件通过系统文件选择器读取，图片可通过系统分享。

<a id="android-build"></a>

## 构建 Android 测试 APK

使用 JDK 17，并在 Android SDK 中安装平台 `android-36` 与 Build Tools `35.0.0`。将 `ANDROID_HOME` 指向 SDK，或用 Android Studio 打开 `android/` 生成本机的 `local.properties`。在仓库根目录安装项目依赖后运行以下命令。

```bash
pnpm android:apk
```

命令会构建网页资源，再用 Gradle Wrapper 输出调试签名的 `release/android/machun1-debug.apk`。可通过 Android Studio 或 `adb install -r release/android/machun1-debug.apk` 安装到测试设备。

Android 版内置两服曲库、称号牌面和部分曲绘，两服成绩保存在应用沙箱中。落雪支持 Token 同步，Token 使用 Android Keystore 加密。日服的 MuNET、Rin 和大饼支持网页登录绑定、同步与 JSON 导入。登录和人机验证在来源网页内完成。各来源的网页会话分别保存，解绑时清除对应会话。导入与保存文件使用系统选择器。

支持 `MULTI_PROFILE` 的 WebView 使用独立配置。Android 9 及以上的旧版 WebView 改用私有进程及独立数据目录。重新登录在备用目录中进行，确认新账号后才替换原绑定。登录页和后台同步共用对应目录，成绩通过管道传回工作台。WebView 91 无法解析 Rin 入口脚本中的类静态初始化块，`RinWebCompat` 仅对旧内核加载的 Rin 公开入口模块做语法和 API 兼容处理。

在 Android 11 上回归测试时，分别打开三个来源的登录页，完成绑定并同步。强制停止后重新打开应用，确认无需重新绑定即可再次同步。取消一次重新登录，检查原账号仍可同步。解绑一个来源后，再检查另外两个来源。
