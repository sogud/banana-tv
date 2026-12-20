# Banana Sources

[发布清单](manifest.json) 管理签名数据版本。包内包含服务端来源配置、插件站点清单，以及单独签名的电视直连目录。适配器 JS、服务端插件宿主、APK、第三方 JAR 和原生运行时仍随各自的构建发布。服务端插件宿主必须已支持对应的站点和运行时。

## 构建和更新

使用 Node 24 和 pnpm 11，从仓库根目录运行。私有配置目录内应有 sources.json、providers.json 和 catalog-signing.pem。签名密钥与 [catalog.pub](catalog.pub) 配对，首次自建时先生成自己的密钥对，在构建 TV 和 Server 之前替换公钥。切勿提交私钥或带订阅信息的包。

1. 更新清单中的 version 与 revision。version 采用三段数字，revision 为单调递增的正整数。只更新同日的内容可只增加 revision。
2. 通过 BANANA_TV_IDS 提供当前已通过检测的来源 ID，逗号分隔。缺省只纳入匹配的启用 CMS。使用受信任的公开直连目录，避免在其中放置私人凭证。
3. 运行 `pnpm sources:release <私有配置目录> <电视公开目录.json>`，生成忽略提交的 catalog.bundle。签名使用 RSA SHA-256。发布器校验来源标识与站点键，并在原目录原子替换。
4. 服务端将 BANANA_BUNDLE 指向只读发布目录内的 catalog.bundle，BANANA_BUNDLE_STATE 指向持久卷中可写的不同文件。挂载整个发布目录以便观察原子替换。每分钟检查一次，校验签名、协议、来源标识与资料库归属后更新。失败继续使用上次有效包。管理中心添加的自定义来源独立保存。
5. 电视通过配对后的普通空间拉取独立签名的直连目录。进入影视时检查，在前台继续更新，下次进入片库应用新目录。自动刷新可在电视来源设置关闭。保留前一份有效包，优先使用用户自定义订阅。服务器离线可直连已缓存的兼容站点，Banana 模式仍需服务器和 PIN。

退回历史内容时使用更大的 revision 重新签发，禁止直接将旧包覆盖为新包。上游能否播放由另行执行的搜索和解码检查判定。普通影视按实际播放版本同步进度，Banana 模式的进度只保存在服务端。

## 电视端复用

- 自用构建指定 `-PprivateTvBundle=true`，可通过 `-PtvBundlePath=绝对路径` 选择候选包。只把签名的 TV 子包和本机已核验的运行组件放进 APK。构建产物不可公开分发。默认构建不带这些资产。
- `direct.mjs` 用站点键、CMS 地址和普通空间权限建立映射。TV 通过 `catalog?tv=1` 读取可选的原站 ID。电视加载对应的原生详情和线路，线上专有条目使用相同的原生播放器。
- `tv-index?after=游标` 按电影索引的 rowid 顺序每次扫描至多 800 行。写入器在内容变动时分配新 rowid。电视在同一事务里写入条目和游标，签名版本变化会重新同步。电视只存元数据，索引超过约 270 MiB 时淘汰旧条目，可用空间低于 100 MiB 则暂停。索引缺失时可向原站搜索。服务器重建或压缩数据库导致 rowid 重排时应同步增加目录 revision。
- 使用隔离的 Provider 模拟器加载同一站点清单，配置 `BANANA_BUNDLE`、`BANANA_PROVIDER_KEY`、`BANANA_PROVIDER_PORT` 和隔离的 `BANANA_DB`。在带 FFmpeg 的服务镜像内运行 `node tools/source-check/tv-coverage.mjs`。可附加来源 ID 和 `--alternate` 复查。每行报告一个来源，区分未下发、未启用、私密来源和实际探测。模拟器执行搜索、详情和解析，FFmpeg 验证首帧。工具不会发布片源包或改写线上健康记录。
