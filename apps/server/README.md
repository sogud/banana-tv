# Banana Server · Web 与 Android TV

服务器保存设备、资料库权限、订阅解析结果、收藏和观看进度。Android TV 的在线结果和本地结果共用原生片单、详情页和播放器。在「影视 → 设置」管理配对。

电视可用本机订阅或自用构建内的签名目录直连上游。配对后，普通影视会优先使用可在本机解析的版本。电视前台分批同步可直连的电影和剧集索引，断开服务器仍可搜索、播放和保存本机记录。已关联到服务器条目的进度会在恢复连接后补传。直连需要互联网。服务端专用线路、在线收藏、Banana 模式和 Web 在线片库需要 Banana Server 在线。

签名来源的独立版本、增量部署和电视直连更新见[片源包说明](../../packages/sources/README.md)。

## 本机运行

从仓库根目录用 Node.js 24 运行。默认监听 [本机 18787 端口](http://127.0.0.1:18787/)，用 Ctrl+C 停止。服务器从 [共享契约](../../packages/sdk/api.mjs) 和 [Web 客户端](../web/index.html) 读取文件，修改后需重启。

```sh
pnpm install --frozen-lockfile --ignore-scripts
./deploy/start-server.sh
```

## 首次登录与管理

在服务器上执行以下命令，用输出的临时密钥替换本机地址 `http://127.0.0.1:18787/#setup=KEY` 中的 KEY。密钥限首次设置，15 分钟内有效，请勿转发。升级时，原先配对私人库的浏览器也可直接设置。

```sh
node apps/server/manage.mjs setup
node apps/server/manage.mjs devices
node apps/server/manage.mjs revoke DEVICE_ID
```

在 iPhone 或 iPad 的 Safari 打开服务首页，点「共享 → 添加到主屏幕」，若有「作为网页 App 打开」请开启。登录页与「管理中心 → 设备」可查看引导。首次从主屏幕打开可能需要重新登录。请勿保存带有设置密钥或配对信息的链接。

Service Worker 仅缓存独立播放页面、播放器脚本、样式与图标。账号接口、在线片库和视频不进入此缓存。用户主动保存的片名、播放地址及保存时的进度存放在本机浏览器中，共用设备时请注意清空片单。

可选 HTTPS 监听使用 BANANA_TLS_CERT、BANANA_TLS_KEY 指向只读挂载的证书链与私钥，BANANA_TLS_PORT 默认 18788。两项必须一起设置，证书需匹配访问地址且受客户端信任。容器需要单独映射此端口。HTTP 端口仍供电视直连服务使用，不对公网开放。HTTPS 与 HTTP 分开保存网页登录状态。

### 本地评分库和 Web 榜单

只供个人非商业使用。Information courtesy of IMDb (https://www.imdb.com). Used with permission. [非商业数据集](https://developer.imdb.com/non-commercial-datasets/)和[使用条件](https://help.imdb.com/article/imdb/general-information/can-i-use-imdb-data-in-my-software/G5JTRESSHJBBHTGX)。禁止把本地库、私有片源或用户记录提交到仓库。剧集补充资料来自 [TVmaze](https://www.tvmaze.com/api)，遵循 CC BY-SA 许可。

设置 BANANA_IMDB 为可写持久卷内的独立 SQLite 文件路径。未指定时禁用本地库。启动时及每小时检查版本，缺库时在低优先级子进程中建库，约每天同步评分，每周重建片名及别名。BANANA_IMDB_SYNC=off 可使用已有库并关闭自动更新。写入同目录的 .next 文件，通过完整性检查后原子替换，旧库保持可读。失败在服务日志告警并于下次检查重试。初次下载和每周重建约 770 MB，平日约 9 MB。仅流式读取 ratings、basics 和 akas，不保留压缩包。手动导入用 node apps/server/imdb-sync.mjs --full，IMDB_INPUT 可选本地原始压缩文件所在目录，避免与后台任务同时写同一文件。

保留有评分、明确非成人的电影、电视电影、剧集和迷你剧，使用主标题、原名与部分中英文别名。匹配要求类型和年份对应，带季号的剧集核对播出年份区间，分季聚合。遇到歧义保留片源分。TVmaze 只在打开已匹配剧集时按公开 IMDb ID 查询，返回分集资料与备用海报，成功缓存一周，最多 300 部。不会把用户搜索词传给 TVmaze。

Web 榜单以本地数据库计算，并非 IMDb 官方排名。高分榜、年代榜默认至少 5 万人评分，人气榜按评分人数排序，冷门佳片要求至少 7.5 分及 1000 至 9999 人评分。每页 24 部，最多展示前 50 页。片源筛选「已收录」表示本地目录有对应条目，「最近播过」要求近 7 天有成功起播回报。「找片源」调用现有搜索。

### 筛选与评分

Web 在片单标题旁提供「筛选」，已选条件可以逐个移除。电视端的「筛选」只作用于已加载的影片，加载更多后会自动更新。片源评分限 0 到 10 分之间且不含 0，排序可结合年份、类型和地区。近 7 天播过使用客户端成功起播回报，仅对有记录的普通点播目录显示，不代表每一集都能播放。

如有获授权的豆瓣元数据，将 BANANA_RATINGS 指向只读 JSON 数组文件。每条记录需要 subjectId、name、category、year、score 和 votes。类别、完整片名（含季数）和年份须一致，忽略重复匹配及已知条目 ID 冲突。评分为 0 至 10 之间的正数，票数为正整数。每 10 分钟重新读取，校验失败保留上一批。默认未接外部数据，不会把片源分标成豆瓣分。

支持登录的扩展会在管理中心的数据源状态列表显示官网链接，仅打开插件声明的 HTTPS 登录地址。网页不读取或同步第三方登录状态。后台检测遇到本地插件桥繁忙时保留原判定，10 分钟后重试。最近验证通过的站点首次检查异常也会再确认一次，明确登录或验证要求除外。

设置用户名、至少 8 位密码和单独的 4 至 8 位数字 PIN。Web 用账号登录。手机和电视连接同一家庭网络，新版电视会自动发现同网段的 Banana Server，找不到时可手动输入服务器地址，选择扫码登录并用已登录的手机确认，也可在 Web「管理中心 → 设备」生成 8 位一次性码，5 分钟内有效。重新生成会替换旧码。电视仅获得观看权限。遗失设备时在此处移除。

「Banana 模式」使用 PIN 解锁，锁定后返回影视首页。两边独立保存收藏、观看进度和搜索记录。在当前空间的「管理中心 → 数据源」检测或停用来源。普通空间可添加 HTTPS 影视和直播订阅。播放页设置适用于连接服务器的客户端。更改登录密码会让其他设备退出。清理目录缓存保留收藏和进度。电视播放器使用本机设置。

可用 `BANANA_LAN_URL` 指定设备页显示的局域网地址。另支持环境变量 `BANANA_CONFIG`、`BANANA_DB`、`BANANA_HOST` 和 `BANANA_PORT`。服务与管理命令要使用同一份配置和数据库。默认数据库为 apps/server/library.sqlite。普通 HTTP 会明文传送设备凭据和视频，只在可信家庭网络使用，勿转发到公网。

## 播放与缓存

Web 和新版电视点海报直接播放，优先从上次位置继续。浏览器限制有声自动播放时，点画面中央继续。Web 选集、切换线路后自动起播。新版电视按确认暂停或继续，左右快退或快进 10 秒，上下打开选集、线路和收藏菜单。

「管理中心 → 服务」显示媒体缓存占用，可选 1、3、5 GB（默认 3 GB，十进制），也可单独清空。上限针对服务器的 `BANANA_DB` 同路径加 `.cache` 的独立 SQLite 文件，所有设备和空间共用容量，按空间和来源区分内容。海报最多复用一天，点播片段最多六小时，按最近使用时间淘汰。缓存含私人内容，保护数据卷，备份可排除此文件。仅在停服后手工处理缓存文件。

仅缓存带已知长度且不超过 8 MiB 的完结 HLS 分片或 MP4 范围响应，跳过直播、密钥、播放清单和视频禁止存储的响应。片单在内存短时复用，普通 CMS 首页最长五分钟内可先显示已有结果并后台更新。播放缓冲、片单数据库、收藏、观看进度和电视直连不计入媒体缓存。

## 来源

默认使用 [示例配置](sources.example.json)。复制为 apps/server/sources.json 后按需编辑，重启生效。这个文件和数据库都包含私人信息，请限制文件权限，不要提交。服务器不读取现有 TV 客户端的配置。内置短片和海报为 © Blender Foundation 的 Spring 静音剪辑，详见 [CC BY 4.0 归属及改动](../../WALLPAPERS.md#included-media)。

`profiles` 声明独立资料库，设备默认进入 home，解锁后访问 private。同一资料库共享收藏和进度。每项来源必须有唯一且稳定的 id、显示名称 name、类别 type 和可访问的 profiles。替换不同内容来源时使用新 id，以免复用旧记录。下列对象按需加入 sources 数组，地址为占位符。

```json
[
  {"id":"tv","name":"直播","type":"m3u","profiles":["home"],"url":"https://list.example/channels.m3u","mediaOrigins":["https://video.example"]},
  {"id":"movies","name":"电影","type":"cms","profiles":["home"],"url":"https://catalog.example/api.php/provide/vod/","mediaOrigins":["https://cdn.example"]},
  {"id":"clip","name":"短片","type":"direct","profiles":["home"],"url":"https://video.example/clip.mp4"},
  {"id":"private-video","name":"私人视频","type":"park","profiles":["private"],"site":"SITE_ID"}
]
```

- [来源适配器](../../packages/sources/index.mjs)复用现有 JS 解析器，支持 M3U、分组文本、MacCMS 详情 JSON 及直接媒体。只加载随代码安装的适配器。第三方 JAR、Python、任意远程脚本不在此服务中执行。
- 服务器默认代理媒体。普通订阅的入口受来源自身和 mediaOrigins 限制。CMS 清单引用其他 CDN 时，只允许通过固定公网地址的 HTTPS 请求读取标准端口或 999 端口的子资源，不转发来源身份头，不跟随重定向。没有扩展名的 HLS 直链可加 `"hls":true`。仅对可以公开地址的 direct 来源使用 `"directPlay":true`，这会将上游 URL 交给客户端，浏览器仍须满足跨域要求。
- [Park 适配器](../../packages/sources/park.mjs)在 Banana 容器内调用 SourceHost、QuickJS 和受限浏览器。每个来源指定一个站点，只能绑定一个非 home 资料库。原生 Node 开发模式只含普通来源。Park 需要 Docker 镜像内的运行库与脚本。
- 服务器只在配对后返回片单。媒体链接是六小时内可用的临时凭据，不能公开分享。重启会清空媒体链接，重新播放即可。SQLite 保存原始媒体地址和观看记录，请同等保护备份。
- 本版不提供转码或离线视频下载。浏览器使用原生视频控件，缺少原生 HLS 支持时由 hls.js 播放。Android TV 使用 Media3。

### 订阅复检

使用 Node 24 运行 `node apps/server/subscriptions.mjs`，按配置检查 CMS 和 M3U 可解析性，失败时重试一次。输出含可用媒体域名，请留在私有环境。该命令只生成报告，部署端按报告设置 `disabled`，重新加载前不会改变在线状态。被禁用的来源不出现在资料库、收藏或历史记录中，恢复后原有记录仍可读取。

家庭点播按上游分类树选择子类，电影等六类在 SQLite 中维护索引，每页最多 32 张卡片。后台每 15 秒尝试推进一个来源，前台缺页时补查，最多同时访问 3 个 CMS 和一个电视插件。临时目录每小时只保留最近 3 万条未关联个人记录的目录行，独立完整索引不受此限制。设置 BANANA_INDEX=off 可关闭后台索引。私人库每次取四个来源，遍历所有分组后继续取上游下一页。订阅返回的新 HTTPS 媒体域名走受限公网请求，不附带原站请求头，不跟随跳转。GitHub 发布附件仅允许从 github.com 的 302 跳转至 release-assets.githubusercontent.com。

### 聚合与健康

MacCMS 按规范化片名与年份分组，Park 优先匹配片号，缺少片号时按标题匹配。直播保持独立。聚合页按设备保存本次翻页顺序，详情汇集同资料库已发现的线路。按集号或集名匹配，单集影片合并正片。插件返回多个清晰度时可以选取。名称和年份不完整时仍可能误合并。线路编号以同一设备最近一次详情为准，服务器重启后请重新打开详情。

来源统计保存于 SQLite。响应耗时是目录与详情请求的指数平滑值。目录、搜索、详情、首段、客户端首帧分别计分，权重为 8、12、10、25、45。播放统计按票据计一次，客户端起播成功不保证完整播放。连续两次请求失败会降低排序，5 分钟后每分钟检查到期项，失败退避至最多 1 小时，通过视频首帧解码后恢复。同步阶段禁用的订阅仍需重新同步审核媒体域名。

### 电影与剧集全量索引

在 BANANA_FILMS 指定独立可写 SQLite 路径，BANANA_FILM_IDS 填已验证的 MacCMS 来源 ID，支持配置文件和管理中心两种来源，以逗号分隔。仅处理启用的主空间来源。每个来源按电影、剧集分类树逐页读取，每次请求最多 100 条，每页事务内同时保存有效元数据和断点。保留上游编号、分类、年份、海报地址等检索字段。未解析到支持的媒体线路时跳过该条目。点开详情时按编号取集数与播放线路，实际视频仍按播放需要加载。

同一上游的镜像只选一个 ID 导入，其他入口保留作备用。仅支持分类浏览、拒绝关键词请求的接口可将 ID 填入 BANANA_LOCAL_SEARCH_IDS，使用本地索引搜索。片名先按 IMDb 编号和季合并，无匹配时使用规范化名称和年份，保留不同来源的详情和线路。

BANANA_FILM_PROVIDERS=on 启用独立插件任务，需同步更新服务端模拟器的 provider.apk，支持 sections 和 section 操作。只读取启用、通过搜索和播放检查、无需等待复检的插件。每轮单线程轮流读取电影和剧集分类，最多运行约 29 分钟。记录每页编号指纹，重启后先检查顶部新条目，遇到上轮首页的重叠条目后从历史断点续读。空首页、重复页、超时会暂停该分类至下一轮。插件未提供更新时间，无法保证发现旧页原地修改或下架。只提供搜索或其他分类的插件不计入全量目录。插件条目通过来源抽测，具体选集和视频在点开后请求。

MacCMS 每 30 分钟调度一次，优先为已完成来源检查新增和有更新时间变化的记录。首次导入每轮预留 25 分钟，后续按分类断点继续。按成功时间向前重叠至少一小时，失败不推进增量时间。各来源独立并发，同一来源顺序请求，失败重试后下次续传。不会主动删除上游已下架的历史项。关机后下次启动会按时间差补查，依赖上游支持 h 参数并正确维护 vod_time。设置 BANANA_INDEX=off 可暂停写入，已有完整目录仍可读取。

管理中心的服务页展示启用来源的去重数量，数据源页展示每个来源的电影数、剧集数和最后同步时间。片名、年份匹配后会进一步采用 IMDb 标识和季号去重。启动时分批加载检索字段，开机后数秒内数量可能变化。目录条目数不代表每条都能随时播放。

### Web 来源管理

在管理中心打开「数据源」。按名称和状态筛选，默认按起播表现排序，每次显示 20 行。「复检失败项」只处理当前筛选范围内待复检的来源。关闭窗口会停止排队，正在检查的一项仍可完成。检测耗时包括查询时间，真实起播统计单独记录，不将服务器探测伪装成客户端观看。

- 「批量导入」支持纯 JSON 的 TVBox sites 中的 type 1 数据接口、MacCMS 地址、每行一条的「名称,地址」和 HTTPS 配置网址。只读取数据，不执行外部脚本和 JAR。单批最多 50 条，文件最多 1 MiB，顺序验证，目录读取及视频首帧通过才保存。重复、无媒体或解码失败会跳过。远程配置不跟随跳转。
- 「添加来源或媒体库」支持 WebDAV、OpenList 和 Jellyfin。使用 Mac mini 本机 localhost 或 HTTPS 输入应用密码或 API 密钥。OpenList 根地址会自动补 /dav/，也可指定完整子目录。使用 WebDAV 代理模式，跨域重定向不会携带凭据。WebDAV 只读扫描至多 12 个目录和 1000 个 MP4、M4V、WebM 文件，复用目录 5 分钟。Jellyfin 使用 API 密钥按 50 条分页直读原文件，浏览器须支持其编码，无转码。
- 只把可信媒体库加入 BANANA_LIBRARY_ORIGINS，填逗号分隔的完整来源（协议、主机、端口，不含路径）。内网及非标准端口必须显式列出。仅向同一来源的指定目录发请求。不要把密码或密钥写进地址。凭据使用 AES-256-GCM 加密，数据库同目录的 library.key 需要安全备份。授予媒体库只读权限。添加后主空间已配对设备也可播放。
- 随附 [NASA](https://images.nasa.gov/) 太空短片和 [Big Buck Bunny](https://peach.blender.org/)（Blender Foundation，CC BY 3.0，Mux HLS）。服务器按需拉流，外部托管状态可能变化。

### 电视插件

可选的 BANANA_PROVIDERS、BANANA_PROVIDER_KEY 指向只读站点清单和独立桥接密钥。插件运行在 Mac 上的专用 Android 模拟器，普通电视包禁用桥接入口。服务端仅调用预装站点。电视直连保留原始本地目录，独立于家庭库的筛选结果。

[电视插件检查](../../tools/source-check/provider-check.mjs) 默认搜索《流浪地球》，无结果时尝试首页片名或另一关键词。可在命令后追加 tv- 开头的站点 ID 限定范围，--alternate 优先搜索《三体》。最多检查前两条结果各两条线路，通过同一媒体代理解出视频帧后才接入。每分钟挑选一个到期的插件，失败项 6 小时后复查，通过项 24 小时后复查。管理中心可手动复查并查看失败阶段。音频、需要额外登录和本机专用协议的项目可能无法通过。

### Park 来源自动过滤

[运行检查](../../tools/source-check/park-check.mjs) 从首页提取关键词，尝试搜索、查询详情、获取线路，再通过回环代理交给 FFmpeg 解码一个视频帧。只有成功解码的插件才会显示，只有搜索通过的插件才加入跨站搜索。无结果和超时并不代表站点永久失效。每分钟最多启动一次后台检查，未检测来源默认隐藏。通过的来源每 24 小时检查，过滤或仅浏览来源每 6 小时复查。检查会访问外部站点，设置 BANANA_PLUGIN_RECHECK=off 可关闭定时任务。Web 和电视在「私人影视库 → 扩展数据源」查看过滤状态。

### 在 Banana 里运行站点脚本

镜像固定使用 [Hentai Park 0.17.1 源码对应版本](https://github.com/twobirdsfly/Hentai-Park/tree/79849c11314a6afb4bc0387b1acb78b8dccbf3cd)（AGPL-3.0-only），启动命令只运行 Banana。内置视频插件由 source-index.json 声明，加载前检查 SHA-256。每个私人库单独初始化宿主，站点 Cookie 仅存在于当前运行期。播放时走宿主的媒体上下文和网络权限检查。没有挂载旧服务的口令、Cookie 或数据。

自写兼容插件可用 Park.register 声明站点标识、允许域名、能力及 feed、search、detail、videos 方法，经审核和打包后更新镜像与索引。也可直接在 plugins 中实现 Banana 的 browse、episodes、choices 和 stream 接口。暂不支持在线安装脚本、交互验证、嵌入网页播放器或仅有内联清单的站点。受限网络仅在确实使用 Fake-IP 时启用 BANANA_ALLOW_FAKE_IP。

## Docker

从仓库根目录构建，构建上下文按 [专用忽略文件](../../deploy/banana.Dockerfile.dockerignore) 限定。容器默认读取示例配置，可挂载私有文件到 /config/sources.json 并将 BANANA_CONFIG 指向此路径。

```sh
docker build -f deploy/banana.Dockerfile -t banana-server:local .
docker run -d --name banana-server --restart unless-stopped -p 127.0.0.1:18787:18787 -v banana-library:/data banana-server:local
docker exec banana-server node apps/server/manage.mjs setup
```

局域网使用时，仅额外发布指定私网地址的端口。更新前停服备份整个 /data 卷和来源配置，保留原卷。

## 接口

除健康检查、账号初始化、登录和配对外，API 都使用 `Authorization: Bearer <设备令牌>`。POST 使用 JSON。字段名见 [浏览器调用](../web/client.mjs) 和 [电视调用](../tv/src/main/java/com/sogud/bananatv/media/ServerActivity.java)。

| 接口 | 作用 |
| --- | --- |
| GET /api/v1/health | 服务存活 |
| POST /api/v1/account | 登录、扫码确认、管理设备与私人 PIN。私人请求附加 X-Space 临时凭据 |
| POST /api/v1/admin | 管理当前空间来源、播放偏好和缓存 |
| POST /api/v1/pair | 用一次性 code 换取电视设备令牌 |
| GET /api/v1/sources | 当前资料库、可见来源、已过滤来源与健康统计 |
| GET /api/v1/catalog | 用 view、source、q、page 查询片单、收藏或最近播放，失败来源单独列出 |
| POST /api/v1/detail | 用 id 和可选的 episode 获取选集、来源、线路与清晰度 |
| POST /api/v1/play | 用 id、episode、line 获取临时媒体地址，序号从 0 开始 |
| POST /api/v1/progress | 记录 id、episode 和 seconds，完成时上报 0 |
| POST /api/v1/favorite | 用 id、enabled 更新收藏 |
| POST /api/v1/logout | 撤销当前设备 |

### 直连和中转

服务端返回的 `url` 仍可供旧客户端中转。普通模式下，符合条件的 CMS 线路和明确启用 `directPlay` 的直链还会收到 `directUrl`。设置 `directPlay: false` 可以关闭该来源的直连。登录、私密模式、自定义凭据、特殊请求头、带查询参数的地址及专用适配器走中转。播放直连时，媒体站点会看到播放设备的网络出口。

电视可独立使用已配置的本地来源和已同步的兼容目录。Web 在直连播放成功后可点「保存到本机片单」。片单按浏览器保存最近 30 条地址，退出账号时清除。在 HTTPS 或 localhost 上首次联网打开并完成 Service Worker 安装后，服务器不可达时重新打开首页即可使用片单。普通局域网 HTTP 无法保证重新打开。仍需能访问片源，失效地址需重新解析。

普通播放页和独立播放页均支持「网页全屏」。点击播放器右上角按钮铺满标签页，再次点击或按 Esc 退出。
