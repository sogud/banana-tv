# Banana TV

给安卓电视一个更安静的首页：中文设置、可调 Dock、动态壁纸、天气和配套屏保。

[构建当前源码](#构建与来源) · [历史版 0.1.11](https://github.com/sogud/banana-tv/releases/tag/v0.1.11) · [Agent 安装指南](README.agents.md) · [English](README.md) · [安装与恢复](docs/install.md)

![首页布局示意，使用演示应用](docs/images/home-preview.svg)

*布局示意图，非真实电视截图；应用列表取决于电视上已经安装的软件。*

## 工作区

三个应用共用一个 pnpm 工作区。Web 与 PWA 位于 `apps/web`，Node 服务位于 `apps/server`，原生 Android TV 位于 `apps/tv`。公共逻辑、分片处理、API、协议和[片源包](packages/sources/README.md)在 `packages/`，检测与目录同步在 `tools/source-check` 和 `tools/source-sync`。

使用 Node 24 与 pnpm 11，在根目录执行 `pnpm install --frozen-lockfile --ignore-scripts` 和 `pnpm start`。执行 `pnpm build:tv` 构建不含私人订阅的调试包。配对后可在「影视」中输入 PIN 进入「Banana 模式」，选择「退出模式」重新锁定。

## 源码预览：0.1.12-dev

当前源码已补充应用排序、五列布局、图标与名称设置、输入源、访问密码和二维码手机配置。壁纸包括十八个保留原索引的选项、新增渐变、每日图片和个人照片；屏保支持在线航拍、照片轮播和时钟。继续使用 Java + Android Views。

Java 命名空间、安装 ID 与组件统一为 `com.sogud.bananatv`。按新应用安装，不迁移此前包名下的数据、权限、Home 选择或屏保设置。

打开 **设置 → 壁纸 → 上传壁纸**，用同一局域网的手机扫码上传 JPG、PNG 或 WebP 图片（单张最多 20 MB）。图片保存在电视上并自动应用。首页长按返回可进入[全屏赏景](docs/wallpaper-peek.md)，按返回、确定或方向键恢复。

源码支持[应用内更新](docs/updates.md)：可配置分发地址、下载备用地址、安装包与签名校验，安装由电视系统确认。国内分发地址尚未部署，默认仍回退到 GitHub。自动检查每天最多一次，可关闭。

这些功能不在 v0.1.11 下载中。每日图片需要主动启用，航拍只在选中时在线播放，手机配置仅在配对期间开放。[素材授权](WALLPAPERS.md)。

## 公开版 0.1.11 已有功能

- 四个可编辑的常用应用入口，以及全部应用列表。Dock 默认 90%，可在 75%–110% 间调整；图标不显示名称标题，保留辅助功能标签。
- 遥控器方向键导航、焦点效果、中文设置和随壁纸取色的面板。
- 五种按日期和时间变色的原生动态背景，加上本地视频、四张静态帧和闲置/系统屏保，共十个内置壁纸选项。
- 输入源、网络和电视设置入口；系统功能按支持的固件版本适配。
- 可选 Home 兼容功能及系统偏好设置，具体权限与恢复办法见安装文档。
- 可选天气：自动按网络出口识别城市，也可手动搜索。图标与温度显示在时间旁，默认关闭，不申请 GPS 权限。
- 可将系统允许接管的应用/媒体快捷键设为打开应用，保留电源、音量、语音、Home、返回和方向键。需要辅助功能；厂商专用键可能无法接管。
- 可隐藏应用或进入电视的应用设置；隐藏不等于卸载。
- 桌面没有广告位、账号系统或分析 SDK。仅天气启用后访问 Open-Meteo，自动城市定位另访问 ipwho.is。

Web 可按地区、类型、评分和年份筛选片单。电视筛选当前已加载的影片，加载更多时自动更新。

## Banana Server

[Banana Server](apps/server/README.md) 为 Web 和 Android TV 提供来源搜索、收藏和跨设备续播。电视从「影视」配对，原有本地来源仍可单独使用。

## 安装

需要 Android 9 或更新版本、电脑和电视在同一可信网络，并开启电视的网络调试。先[构建当前源码](#构建与来源)，再执行以下命令；这些命令不适用于历史版 v0.1.11 APK：

```sh
adb connect TV_IP:5555
adb -s TV_IP:5555 install -r apps/tv/build/outputs/apk/debug/tv-debug.apk
adb -s TV_IP:5555 shell am start -n com.sogud.bananatv/.MainActivity
```

把 `TV_IP` 换成电视的实际地址；端口和调试方式以电视为准。先试用，再按[文档](docs/install.md#native-home-on-the-development-tv)配置默认 Home。小米部分固件需要电脑 ADB 才能切回原桌面，不能把安装 APK 当成已接管 Home。维护后关闭不再需要的网络调试，不向公网开放 ADB。

### 让 Agent 安装

在代码助手中打开项目，使用[给 Agent 的安装与操作指南](README.agents.md)。它包含环境准备、模拟器与电视构建、签名检查、订阅接入和排错。可以直接发给 Agent：

> 阅读 AGENTS.md 和 README.agents.md，把 Banana TV 安装到我指定的模拟器或电视。先确认 ADB server、设备 serial、现有包名与签名，保留已有数据，按试用模式启动。报告实际验证结果；修改默认 Home、系统包或重启电视前，另行取得授权。

## 当前边界

v0.1.11 是首个公开预览版；当前源码为 0.1.12-dev。软件要求为 Android 9 / API 28 及以上。小米专用系统功能按固件版本适配；同一品牌或 Android 版本不代表系统权限与接口完全相同。

更换包名前，0.1.10 已验证原生 Home、壁纸播放器连续性、部分输入源/设置入口及系统屏保。0.1.11 新增上述外观、天气与按键设置，已完成构建检查。新包名下的实体电视功能需要重新验收，包括 Home、开机、唤醒、开机广告、投屏、米家遥控及 HDMI 实际音画。

已发布的 v0.1.11 运行在电视现有的安卓系统上，不包含影视来源或播放器。当前未发布源码已加入原生影视中心，功能与验证范围见下文。窗口请求 60 Hz，内置视频 30 fps，不承诺全场景稳定 60 fps。

新包名下的后续更新需使用相同签名。遇到签名冲突先找匹配的密钥，不要直接卸载清数据。

## 构建与来源

源码与测试目录统一为 `apps/tv/src/{main,androidTest}/java/com/sogud/bananatv/`，与 Java 命名空间、安装 ID 和组件名一致。

使用 JDK 17、Android SDK Platform 35 和 Build Tools 34.0.0：

```sh
./gradlew --no-daemon :tv:assembleDebug
```

整合后的源码采用 [GPL-3.0](LICENSE)，原桌面的 MIT 声明保留在 [LICENSE-MIT](LICENSE-MIT)，已发布 v0.1.11 仍为 MIT；Outfit 字体 SIL OFL 1.1；内置 *Spring* 视频与静态帧 CC BY 4.0，© Blender Foundation。原私人插画包不随公开源码或 APK 分发。素材修改与哈希见 [WALLPAPERS.md](WALLPAPERS.md)。

## 未发布：原生影视中心

源码提供统一片库、跨源搜索、同片来源聚合、常驻分类栏、详情、线路与选集、原生播放及继续观看。**未提供本地构建配置时，APK 不内置订阅。** 请在「影视 → 设置 → 来源配置」自行添加可信配置，也支持扫码后用手机填写。私用构建会自动读取根目录 `banana-tv.config.json`，见[订阅配置](docs/subscriptions.md)；公开构建应显式选择空白示例。配置默认每天检查更新，失败时保留缓存。完整离线目录仍可通过参数指定，见[来源配置维护](docs/source-catalog.md)。[qist/tvbox](https://github.com/qist/tvbox) 等上游由用户自行选择；我们维护聚合配置与兼容层，不维护上游接口，也不保证每个条目可播放。私用开发版直接复用现有 JAR、JavaScript 和 Python 运行时，保留已完成的自研 HTTP 层；实验替代实现不进入默认构建。当前版本仍包含 GPL 代码。

大类下方现可选择片源提供的二级分类。片库结果和海报支持有容量上限的本地缓存；打开时先展示已有内容，后台更新失败时仍保留缓存。

整合后的源码采用 GPL-3.0；原桌面的 MIT 版权声明保留在 LICENSE-MIT，已发布的 v0.1.11 协议不变。

[使用文档](docs/quick-start.md) · [订阅与打包](docs/subscriptions.md) · [功能对照](docs/comparison.md)
