# Banana TV 桌面端

桌面端采用 [MyGo](https://github.com/egoist/mygo)，订阅插件用 [MoeJS](https://github.com/MoeForge/moejs) 执行，参考 [MyGo Music](https://github.com/egoist/mygo-music) 的宿主与插件分工。目前验证范围是 Apple Silicon Mac。

## 运行

在 `desktop/` 下运行 `go run .`。用 MyGo CLI 0.7.3 执行 `mygo build -skip-dmg`，可以打包本地试用的 `.app`。

- 从左侧「首页、电视直播、影视」切换浏览。侧栏的订阅菜单可切换、刷新和管理订阅。添加 M3U、带 `#genre#` 的文本直播列表，或用「影视 CMS」添加返回详情列表的 JSON 地址（通常使用 `ac=detail`）。直播可用 `[` / `]` 切台。
- 影视页读取 CMS 的分类表，选择分类时按各来源的分类编号加载片单。
- 在「打开视频」粘贴单个视频地址，例如 MP4 或 HLS。点播支持选集、拖动进度及前后跳 10 秒。「最近播放」保存最近 24 项，点击封面续播点播或返回直播。开播前检查同频道或同一集的线路，播放中断时可确认切换并保留点播进度。
- 在「管理来源 → 插件」安装本地 `.js` 文件，再到「订阅」选用该插件。节目和订阅地址由用户提供。

## 编写订阅插件

插件导出同步的 `load` 函数。Go 下载订阅，将正文 `body` 和重定向后的地址 `url` 传给 MoeJS。插件返回 `{ items }`，每个节目包含 `name`、`url`、`kind`（`live` 或 `video`）及可选的 `group` 和 `poster`。相对播放地址和海报地址以最终订阅地址为基准解析。解析失败可以返回 `{ error: "可读错误信息" }`。

下面的插件可导入由 `name` 和 `url` 组成的 JSON 点播列表。

```js
export function load({ body }) {
  const items = JSON.parse(body);
  if (!Array.isArray(items)) return { error: "订阅内容应为 JSON 数组" };
  return {
    items: items.map(({ name, url }) => ({ name, url, kind: "video" })),
  };
}
```

订阅请求最多 12 秒、正文最多 4 MiB。插件执行最多 2 秒、JS 内存上限为 48 MiB，权限限于处理传入的内容。播放由系统 WebView 负责，Go 在本机回环地址转发媒体及 HLS 分片。TVBox 脚本和 MyGo Music 插件使用各自的接口，迁入时需要适配。

最近播放的默认封面「富士暮色」由 Romain Guy 拍摄，按 CC0 使用。桌面端将项目已有的 4K 版本缩至 1920 × 1080。详见[壁纸来源](../WALLPAPERS.md#landscape-photographs)。
