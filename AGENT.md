# dotSearch

一个**重写搜索引擎结果页**的 [UserScript](https://www.tampermonkey.net/) 项目。

不是给原站打补丁，而是把结果页整个换掉：用统一结构重建结果列表，
再在此之上做完整的视觉风格化。

- **已支持引擎**：Bing、Google、百度（各自独立产物）。Bing 的搜索前端有多个**等价**入口：
  `www` / `cn` / `www2` / `www4` …（必应按 IP 分流，同一个域名在不同
  网络下给出中国版或全球版；备用子域也随可用性增删）。
  脚本用 `*.bing.com` 通配注入，站点识别走**后缀判定**，新增别名无需改代码。
  Google 按国家/地区分布到 `google.com.hk` / `google.co.jp` / `google.de` …，
  用正则 `@include` + 后缀判定覆盖；只接管网页搜索，不碰图片/视频/新闻。
  百度只接管 `www.baidu.com/s`（含裸域 `/s`），只收 `.result` 自然结果，
  不把 `.result-op` 的百科 / AI / 资讯富卡片混进普通列表。
- **构建**：TypeScript → esbuild → **每个引擎一个独立产物**
  （`dist/dotSearch-bing.user.js` / `dist/dotSearch-google.user.js` /
  `dist/dotSearch-baidu.user.js`）。一份源码、按 `--engine=<id>` 分别产出，
  各引擎的 `@match` 与脚本体名互不干扰；构建期条件会把其它引擎的适配器裁掉。

> **文档约定**：未经用户明确要求，**不要修改 README**。
> 开发记录、决策、校准信息与验证结论统一写入 `AGENT.md`。

---

## 快速开始

```bash
npm install         # 安装依赖
npm run watch       # 监听 src/ 变更，自动重建（开发版）
npm run serve       # 起本地服务，供 Tampermonkey 以 URL 安装
npm run build       # 单次构建（正式版，默认 bing）
npm run build:google # 构建 Google 正式产物
npm run build:baidu # 构建百度正式产物
npm run build:all   # 构建全部已启用引擎的产物
npm run check       # 仅做 TypeScript 类型检查
npm run verify      # 类型检查 + 构建
npm run verify:google # Google 离线适配器 + 结果页 + 拼页验证
npm run verify:baidu # 百度离线适配器 + 结果页 + 设置菜单 + 拼页验证
npm run verify:switch # 产物联动：同伴检测、切换菜单内容与当前引擎排除
npm run sample:google # 网络可用时抓取真实 Google 页面（可换地区域名 / 代理）
npm run release:all # 各产物分别做发版前检查
```

正式产物 `dist/*.user.js` **纳入版本控制**，供 jsDelivr 直接分发；
`dist/dev/` 仍由 `.gitignore` 排除，属于临时开发产物：

| 命令 | 产物 | 用途 |
| --- | --- | --- |
| `npm run build` | `dist/dotSearch-bing.user.js` | 正式版，`@updateURL` 指向 jsDelivr |
| `npm run watch` | `dist/dev/dotSearch-bing.user.js` | 开发版，`@updateURL` 指向本机服务 |

> 产物名由 `src/meta.ts` 的 `ENGINE_BUILDS[engine].slug` 决定，
> `scripts/build.mjs` 与 `scripts/serve.mjs` 都从那里取 —— **改名只改这一处**。
> 早期版本把文件名写死在 5 个地方，改名时漏一处就会得到一条 404 的安装链接。

> **Windows 装依赖提示**：新版 npm 会拦截 esbuild 的 postinstall（`npm warn install-scripts`），
> 二进制可能没落地。若 `npm run build` 报找不到 esbuild，用系统 Node 补跑一次：
>
> ```bash
> "C:/Program Files/nodejs/node.exe" node_modules/esbuild/install.js
> ./node_modules/.bin/esbuild --version   # 应输出版本号
> ```

---

## 安装到 Tampermonkey

推荐用**方式 A（URL 安装）**，因为改完代码只需刷新页面就能生效，不用反复复制粘贴。

### 方式 A：本地服务安装（推荐，开发用）

需要两个终端。

```bash
# 终端 1 —— 起服务
npm run build:dev
npm run serve
# 输出：[serve] 安装地址：http://127.0.0.1:8777/dotSearch-bing.user.js

# 终端 2 —— 监听重建（改完代码自动生效）
npm run watch
```

然后：

1. 浏览器里打开 <http://127.0.0.1:8777/dotSearch-bing.user.js>
2. Tampermonkey 会弹出安装页 → 点 **安装**
3. 打开 <https://www.bing.com/search?q=test>，广告位应已隐藏

之后每次改 `src/` 的代码，`npm run watch` 会自动重建，`dist/dev` 已设 `Cache-Control: no-store`，
**刷新 Bing 页面即可看到新效果**。脚本名带 `(Dev)` 后缀，可与正式版共存。

> 服务默认只监听 `127.0.0.1:8777`，不对外网暴露。换端口用 `npm run serve -- --port 9000`
> （同时要改 `src/meta.ts` 的 `DEV_SERVER`）。

### 方式 B：手动粘贴（一次性安装）

1. 跑 `npm run build`
2. Tampermonkey 图标 → **添加新脚本**（或新建空脚本后全选删除默认内容）
3. 把 `dist/dotSearch-bing.user.js` 全文粘贴进去
4. `Ctrl+S` 保存

缺点：每次改代码都要重新复制一遍。

### 方式 C：正式发布后自动更新

`meta.ts` 里正式版的 `@updateURL` / `@downloadURL` 与 `@icon` 统一指向
jsDelivr 公共 CDN：`https://cdn.jsdelivr.net/gh/alt021/dotSearch@main/...`。
图标来自已提交的 `assets/icon/`，推送后即可生效；更新地址指向 `dist/`。
配好之后，Tampermonkey 会自动检查并升级，用户侧只需打开那个 URL 首次安装。

> **注意**：正式产物 `dist/*.user.js` 已入库，推送后 jsDelivr 即可取到；
> `dist/dev/` 不入库。发版前必须跑 `npm run release:all`，让入库产物与
> 当前源码、版本号一致。jsDelivr 对 `@main` 有缓存，刚推送后可能短暂
> 返回旧文件或 404，必要时用带版本的查询串刷新。

---

## 验证是否生效

装好后按以下顺序检查：

1. 打开 <https://www.bing.com/search?q=test>，页面应只剩搜索框与结果列表
2. 顶栏、页脚、侧栏、广告、Copilot 面板应全部消失
3. 页头「BING — 检索」那一行的末尾有 **菜单** 按钮，点开可见 **附加设置**
   （本脚本自己的功能，排在第一位；结果过滤是它的子页）、账户入口
   （未登录显示「点击登录 Bing」，已登录显示「已作为 X 登录」）、
   Microsoft Rewards 与搜索设置。装了不止一个引擎版本时，左侧还会多出
   **切换** —— 用当前关键词换一家再搜（见「产物联动：切换引擎」）
4. 结果链接应指向**真实站点地址**（而非 `bing.com/ck/a` 中转），点击在新标签打开
5. 页面 DOM 应大幅缩减（实测 378 → 56 节点）
6. 在「附加设置 → 结果过滤」里加一条 `csdn.net` → 选「隐藏该结果」，
   对应条目应立即变为灰字占位，单击可正常恢复
7. 结果列表底部应有 **SHOW MORE** 按钮，点击后追加 10 条结果、地址栏不变；
   没有更多结果时按钮消失。若同时装着东方永页机，它应停止工作、侧边工具条消失

排查：在控制台执行 `window.__searchEnhanceDebug__ = true` 后刷新，
即可看到 `[dotSearch]` 开头的 info 级日志；
关键诊断（如重写完成、分页线索缺失）一律以 `console.warn` 输出，无需开关即可见。

---

## 拼页：加载更多

重写后的页面**不再渲染页码栏**。列表末尾固定一个 `SHOW MORE` 按钮，
每次抓取下一页（默认 10 条）并追加到 `ol.se-list`；地址栏保持不变，
刷新页面会回到第一页 —— 与用户对「加载更多」的直觉一致。

### 为什么自己抓取

跳转到下一页会让用户失去已读到的位置，也意味着页码栏必须存在。
抓取同站点的下一页 HTML、用 `engine.extractResults()` 解析后追加，
才能得到一条连续的结果流。页面之间不再有分割线：
页码栏移除后，列表底部只剩按钮，用留白分隔即可。

### 单次检索最多 100 条

`load-more.ts` 的 `MAX_TOTAL_RESULTS = 100`，手动点击与自动加载共用。
上限在**追加前**卡住：每页 30 条时 90 之后那一页只取还差的 10 条，
不会整页追加冲到 120。达到上限、或抓回来的页面**没有新结果**
（按 URL 去重后为 0）时，按钮隐藏并标记为到底。
去重用结果的真实地址（`url ?? link.href`），不按条数差判断。

### 下一页地址怎么拼

`resolvePagination()` 只写入状态（`pageSize` / `pageNumber` / `maxPage`），
不再生成任何页码链接。`buildPageUrl(page)` 按 `first=(page-1)*size+1`
在当前基址上改写地址；隐私模式下先经 `sanitizeSearchUrl()` 净化。

### 每页条数必须用「实际结果数」兜底

分页控件有时只暴露一个 `first=`（只有「下一页」），偏移量集合里没有相邻差
→ `detectPageSize()` 会回退到 10。若真实每页条数不是 10，序号就会整页偏移：

- 页号算错 → 序号偏移为 0 → **第二页又从 01 开始**；
- 抓取地址算错 → 下一页仍停在当前页，追加的全是重复条目。

`resolvePagination()` 因此接收当前页实际条数作为 `sizeHint`。
但条数要**先归位到标准档位**（10/20/30/50）再用：www 版会先渲染
1~9 条、稍后才补满，直接取用会把每页条数测成 9 或 1 ——
生成的第 3 页地址变成 `first=19`（仍停在第二页）。
`snapPageSize()` 负责这一步。

### 分页是晚到的

重写发生在 `document-start`，等到的常常只是**当前页自己那一个** `first=` 链接
（www 版尤其明显）。此时 `maxPage` 会被算成当前页，按钮可能不知道该露出来。

因此重写提交后由 `watchSourcePagination()` 继续观察数据源
（原站 DOM 仍在文档中，必应会继续往里补分页）。原站补齐后
`refreshPagination()` 只增不减地扩充 `paginationMaxPage`，并派发
`dotsearch:pagination-updated`；`load-more` 收到后重新判断按钮是否显示。
观察器挂上时还会主动查一次 —— 补齐也可能恰落在「提取之后、
观察器之前」那段构建时间里。

### 序号

序号是**全局**的：第 2 页（`first=11`、每页 10 条）的第一条是第 11 条结果，
从 `pageStartIndex()` 起算，不重新从 01 数。追加时在
「当前页起点 + 已加载条数」上续号；页头只显示总条数，不再有「第几页」。

### 自动加载

设置项 `autoLoadMore`（附加设置 → 自动加载更多结果，默认关闭）。
开启后由 `IntersectionObserver` 观察按钮（提前 300px），进入视口即加载；
每批加载完成后若按钮仍在视口内且未到上限，会继续下一批，
直到被新内容挤出视口。`refreshAutoLoad()` 供设置面板在开关打开后立即触发。

### 停用东方永页机（Pagetual）

本脚本自己做拼页后，不能再让永页机同时接管：它按原站结构插入新页，
既不进我们的列表，也绕过了 100 条上限。

- 它的单例标记是页面 window 上的 `initedPagetual`，已有值就直接 return。
  `src/index.ts` 在 `document-start` 抢先置位（仅必应产物），
  早于它自己的 300ms 初始化。
- 执行顺序不保证时，`pagetual-guard.ts` 兜底：移除它的侧边控制器、
  `Page N` 分隔条与选择器浮层，并把它后来插入的原站结果条目搬回
  `#se-source`，避免以原站样式混进列表或留在页面上。
- 只在必应上停用：其它引擎没有接「加载更多」，赶走永页机就等于没有翻页。


---

## 常见问题

**脚本没反应？**

- 确认当前 URL 匹配 `@match *://*.bing.com/search*`，且是**搜索结果页**（路径必须是 `/search`）
- 若结果区正常但样式全无，说明 `src/styles/base.css` 未注入
- Tampermonkey 图标里确认脚本处于启用状态
- 打开调试日志看控制台输出

**菜单按钮不出现？**

- 它只在搜索结果页挂载，位置在页头「BING — 检索」那一行的末尾
- 确认脚本已启用且页面已被重写（正文应是干净的列表）

**改了代码没变化？**

- 确认 `npm run watch` 正在运行
- 强制刷新（`Ctrl+Shift+R`）排除浏览器缓存
- 确认装的是 Dev 版而非正式版（看脚本名有没有 `(Dev)`）

**esbuild 报 EBUSY / 找不到二进制？**

见上文「Windows 装依赖提示」。本质是托管版 `node.exe` 被锁，用系统 Node 补跑 `install.js` 即可。

---

## 目录结构

```
src/
├── index.ts                 入口：启动 Runner
├── meta.ts                  单一元信息来源（按引擎的 @match、产物名、@grant、版本头）
├── types/
│   ├── engine.ts            EngineAdapter 接口 —— 新增引擎只需实现它
│   ├── feature.ts           Feature 接口 —— 新增功能只需实现它
│   ├── env.d.ts             GM API 声明
│   └── css.d.ts
├── core/
│   ├── runner.ts            调度：识别引擎 → 依次执行各功能
│   ├── env.ts               日志、样式注入
│   ├── dom.ts               waitForSelector / SPA 导航监听 / 文本归一化
│   ├── page-window.ts       取页面 window（presence 与 sync 共用同一对象）
│   ├── sync-channel.ts      附加设置跨脚本通道：发布 / 读取配置快照
│   └── presence.ts          产物联动：登记本引擎、读取其它已安装产物
├── engines/
│   ├── ids.ts               引擎标识清单（运行时只带走这一行数组）
│   ├── index.ts             引擎注册表（按 __SE_TARGET_ENGINE__ 裁剪）
│   ├── bing.ts              ✅ 已接入（含账户入口、设置页折叠清单）
│   ├── google.ts            ✅ 已接入（地区域名、start= 拼页、无账户钩子）
│   └── baidu.ts             ✅ 已接入（pn= 拼页、菜单直开设置、无账户钩子）
├── features/
│   ├── index.ts             功能注册表（顺序即执行顺序）
│   ├── strip-to-results.ts  结果页重写：重建页面 + 保留隐藏数据源 + 页码状态 + 序号
│   ├── tool-menu.ts         页头「切换」/「菜单」按钮与弹出面板
│   ├── filter-store.ts      过滤规则存储（GM 脚本级存储，跨源共享）
│   ├── filter-panel.ts      过滤设置浮层（嵌在「附加设置」里）
│   ├── settings-panel.ts    「附加设置」总面板（过滤是它的子页）
│   ├── settings-store.ts    各项开关的持久化
│   ├── config-sync.ts       附加设置跨脚本互通的编排（发布 / 采纳）
│   ├── settings-cleanup.ts  在必应设置页折叠已被本脚本取代的项
│   ├── privacy.ts           链接净化（去掉追踪参数，可选）
│   ├── load-more.ts         拼页：SHOW MORE / 自动加载（上限 100 条）
│   └── pagetual-guard.ts    检测到东方永页机时让它退出
└── styles/base.css           重建后的基础样式

scripts/
├── lib/browser.mjs           测试浏览器入口（统一指向本机 Obscura，CDP）
├── build.mjs                 esbuild 打包（支持 --dev / --watch / --engine）
├── build-engine.mjs          按引擎构建（位置参数，避开 shell 吞引号）
├── serve.mjs                 本地静态服务，供 Tampermonkey 以 URL 安装
├── fetch-sample.mjs          抓取真实 Bing 结果页快照
├── fetch-google-sample.mjs   抓取真实 Google 结果页（换地区域名 / 代理校准）
├── fetch-settings-page.mjs   抓取必应设置页快照（验证折叠用）
├── verify-strip.mjs          离线快照验证（不依赖网络，深度断言）
├── verify-live.mjs           实时站点验证（真实 Bing，可换入口 / 代理）
├── verify-responsive.mjs     桌面版式验证（不同窗口宽度下布局一致）
├── verify-pagination.mjs     拼页状态：按钮就位、序号随 first= 连续
├── verify-google.mjs         Google：适配器纯逻辑 + 离线 SERP + start= 拼页
├── verify-baidu.mjs          百度：适配器纯逻辑 + 离线 SERP + 设置菜单 + pn= 拼页
├── verify-switch.mjs         产物联动：同伴检测、切换菜单、当前引擎排除
├── verify-sync.mjs           附加设置跨脚本互通：继承、收敛、升级与边界
├── verify-session.mjs        账户会话检测（桌面顶栏）
├── verify-settings.mjs       附加设置与设置页折叠验证
├── verify-sanitize.mjs       链接净化单测
├── verify-artifacts.mjs      产物自检（头部、产物名、@match / @include、图标）
├── verify-release.mjs        发版前检查（按引擎）
└── check-underline.mjs       菜单文字下划线目视校验（需人工看截图）

assets/icon/                  标识与各引擎变体（唯一来源，README 与 @icon 共用）
├── dotsearch.svg             项目主标识：正版 #111 + #E30613 红点，透明底
├── dotsearch-reverse.svg     主标识反白版：#FFF + #FF2A34
├── dotsearch-bing.svg        Bing 产物：#111 + #008373 绿点
├── dotsearch-bing-reverse.svg    Bing 反白版：#FFF + #2EC4A6
├── dotsearch-google.svg      Google 产物：#111 + #4285F4 蓝点
├── dotsearch-google-reverse.svg  Google 反白版：#FFF + #8AB4F8
├── dotsearch-baidu.svg       百度产物：#111 + #2529D8 Logo 蓝
├── dotsearch-baidu-reverse.svg   百度反白版：#FFF + #7D83FF
├── lockup.svg                项目主标识 + 字标（README 页头，红点红 Search）
├── lockup-dark.svg           同上，反白（#FF2A34）
└── preview.html              标识规格页（红点主标识；正/反、尺寸阶梯、构造取值、色值）
```

---

## 架构约定

### 按引擎构建（一份源码，多个产物）

项目从「一个脚本兼容多引擎」改为**每个引擎一个独立脚本**：
每个引擎有自己的 `@match` 集合与脚本体名，安装后互不干扰。

- `src/meta.ts` 的 `ENGINE_BUILDS` 是唯一配置点：`displayName`、`slug`、`matches`。
  新增引擎在这里加一项，构建侧只需 `--engine=<id>`。
- 构建时通过 esbuild 的 `define` 注入 `__SE_TARGET_ENGINE__`，
  `engines/index.ts` 用构建期条件**只把目标引擎放进注册表**。
  不能用「全部 import、运行时 filter」：esbuild 无法删除运行时分支，
  另一个引擎的适配器（Rewards、账户判据）会留在产物里。
- 正式构建开启 `minifySyntax`，把 `if(false)` 一类的死代码整块删掉；
  开发构建保留可读格式。
- 产物名由 `slug` 派生（`dotSearch-bing.user.js`），
  构建脚本、本地服务、验证脚本都从同一处取，**不写死文件名**。

### 产物联动：切换引擎

页头在「菜单」左侧还有一个「切换」，用当前关键词换一家引擎再搜一次。
它只在**装了不止一个** dotSearch 产物时出现，且只列真正装着的那些 ——
不列自己，也不列没装的。实现见 `core/presence.ts`。

#### 为什么必须跨引擎注入

用户脚本之间**没有共享存储**：

- `GM_getValue` / `GM_setValue` 按脚本实例隔离，多个产物即使同名同命名空间也读不到彼此；
- `localStorage` 按源隔离，`bing.com` 读不到 `google.com` 写的键。

所以「知道对方装没装」只有一条路：让产物**同时出现在同一个页面上**。
`meta.ts` 的 `PEER_INCLUDES` 给每个产物追加其它引擎搜索页的 `@include`，
产物在那里**只登记、不接管**：往页面 window（`unsafeWindow`）写入
`{ name, origin, path, param }`，随即退出 —— 不重写、不注入样式、
也不置位永页机标记（`setPagetualOptOut` 只在接管本页时执行，
否则同伴页面上会把那个引擎自己的翻页赶走）。

#### 这条通道的边界

- **可访问域名变多**：产物头部会声明其它引擎的搜索页（以 `@include` 追加，
  不动各自的 `@match`，`verify-artifacts` 的「只带本引擎 @match」仍然成立）。
  只覆盖搜索结果页，设置页与首页不参与。
- **检测 = 本页此刻在跑哪些产物**。同伴被禁用、注入失败，都按「没装」处理，
  切换项随之消失 —— 不会留下点了没反应的入口。也正因为是「此刻在跑」，
  新装一个版本后要**刷新页面**才会出现（脚本只在页面加载时注入一次）。
- **登记表挂在页面 window 上**，页面脚本也能改。`presence.ts` 因此用
  `ALLOWED_HOSTS` 校验主机名：登记项只用来拼切换地址，不能成为任意跳转入口。
- 切换在**同一标签页**打开（等于是换一家再搜一次）；菜单里的站内入口仍是
  新标签页。两者语义不同，不要为了「统一」把切换改成新标签页。

#### UI

「切换」与「菜单」共用同一套 popup 结构（`.se-menu-popup` → `.se-menu-nav`
→ `.se-menu-link`）与开合逻辑（`wire()`）；每个按钮各包一层 `.se-menu-item`
作为 popup 的定位参照，否则两个面板会一起从最右侧弹出。
同伴晚于本脚本注入时，靠 `dotsearch:presence` 事件补建切换按钮。

### 标识与图标（`assets/icon/`）

标识与代码分开存放，**唯一来源是 `assets/icon/`**：脚本头部的 `@icon`、
README 的页头都指向那里的文件，改图标只换文件，不动代码。

- `ENGINE_BUILDS[id].iconFile` 决定该引擎的 `@icon`，由 `iconFor()` 派生
  （与 `@downloadURL` 同一个 `CDN` 前缀常量）。Bing 版用绿点图标，
  Google 版用 Google 蓝，百度版用百度 Logo 蓝；**项目文档与 README
  始终使用红点主标识**，不要因为产物换色而把文档里的 lockup / preview 一并改色。
- `assets/` 与正式产物 `dist/*.user.js` 都会随仓库提交，因此 `@icon`
  与 `@downloadURL` 推送后都能被 jsDelivr 取到；`dist/dev/` 不提交。
- ⚠️ **无底板 + 只有黑与强调色的代价：纯黑在深色底上会消失。** 处理办法是每个标识
  配一份反白版（黑→白、强调色→深色提亮值），README 用
  `<picture>` + `prefers-color-scheme` 自动切换。
  ❌ **不要用「加底板」来解决** —— 那等于把图标做成卡片，与「无底板」的约定相抵。
- README 只在顶部放一枚 lockup（图标 + 字标），正文保持原样。
  文档字标里只把 `Search` 染红，与红点同色 —— 与站内「强调色全站仅一处」是同一条原则。
  引擎产物各自换点色，但文档标识不跟着换。
- ⚠️ README 的图片块要包在 `<p>` 里：裸 `<picture>` 在部分 Markdown 渲染器
  里会被当成行内 HTML，与相邻内容挤到同一行。

#### 图标本身的取值（32 网格）

三根规则线左缘同一起排、右缘参差，**栏高不等**（`5.5` / `4` / `5.5`）——
「有规则、但不规则」，这是它不像菜单图标的原因。红点 `r=4.4`
落在细栏的轴线 `cy=16.25`，**右缘与第一栏右缘严格对齐在 `x=29.5`**。
四边留白 `3.5`。

小尺寸的判据只有一条：**红点在 16px 下必须是能看见的色块**。
初版 `r=3.75` 在浏览器标签页里缩成一个红点，才加到 `4.4`。
几何对所有引擎变体一致，只替换点色（Bing 绿 / Google 蓝 / 百度 Logo 蓝）。

### 引擎适配（`EngineAdapter`）

搜索引擎之间差异很大，所以**所有选择器都收敛在 `engines/*.ts` 里**，功能模块不允许直接写 `querySelector('#b_results')` 这类引擎专属代码。适配器职责：

| 成员 | 说明 |
| --- | --- |
| `isSearchPage` | 该 URL 是否搜索结果页 |
| `parseQuery` | 取出搜索词（Bing 用 `q`，百度用 `wd`） |
| `resultContainerSelector` | 结果容器，供 `waitForSelector` 等待 |
| `resultItemSelector` | 单条结果节点 |
| `getAdSelectors` | 广告 / 推广位选择器 |
| `extractResults` | 提取标题、链接、摘要 |
| `isAlreadyInjected` / `markInjected` | 防止 SPA 重复注入 |
| `theme` | 本引擎的强调色（浅色 / 深色），必填 |

必应的 `isSearchPage` 用**后缀判定**（`bing.com` 及其任意子域 + `/search`），
而不是主机名白名单。它的搜索前端有 www / cn / www2 / www4 等多个等价入口，
备用子域还随可用性增删 —— 白名单天生追不上，而**漏掉一个的后果不是
「功能降级」，是脚本静默退出、整个增强都不生效**（www4 就这么漏过一轮）。
`hostnames` 字段仅供日志与调试查看，不求穷举，新增别名无需改代码。

同理，菜单里指向站内的入口（登录、搜索设置）取 `location.origin` 而非
写死 `www.bing.com`：用户改用备用域名，往往正是因为 www 那一侧访问不了，
写死就把人弹回打不开的域名。Rewards 例外 —— 它在另一个子域上。

#### 账户会话检测

`captureSession` 的判据只有顶栏一套：

| 判据 | 怎么取 |
| --- | --- |
| `#id_a` / `#id_l input[type="submit"]` / `#id_p` | 顶栏还在 DOM 里，同步读取 |

顶栏会被重写清掉，因此必须在清空 DOM 之前采集一次。
「已登录」的最强信号是头像图片被显示出来（`#id_p` 不再是 `display:none`），
其次是头像/按钮文案不再是「登录」；顶栏判据缺失或含义不明时按未登录处理。

`npm run verify:session` 校验账户入口的去向（微软账户页 / 站内登录端点）。

### 功能模块（`Feature`）

一个功能只描述「做什么」，不关心在哪个引擎上做。三个方法：

- `supports(engine)` —— 是否在当前引擎生效
- `onNavigate(ctx)` —— 首次加载和每次换词后都会执行，**必须自己保证幂等**
- `dispose()` —— 引擎切换时清理副作用

所有功能常驻启用 —— 原先的开关机制（Tampermonkey 菜单）已移除。
「附加设置」里的选项只控制**行为细节**（如链接净化、过滤规则），
不控制功能是否加载。

### SPA 导航

Bing / Google / 百度换词都不刷新整页，只改 URL 和部分 DOM。因此 `onUrlChange()` 同时打了 `pushState` / `replaceState` 补丁和 `popstate` 监听——只靠 `popstate` 会漏掉大部分换词。

### document-start 下的安全前提

`@run-at document-start` 意味着脚本会**早于文档树**执行。实测那一刻
`document.documentElement` / `head` / `body` **三者全是 null**，
`document.readyState === 'loading'`。因此启动路径上不能同步访问它们：

- `waitForSelector()` 观察 `document` 本身（任何时刻都是合法 Node），
  而不是 `document.documentElement`；
- `injectStyle()` 在 `head` / `documentElement` 都不存在时先排队，
  等根元素出现再插；
- 注入标记只在启动**成功**后保留。启动若中途失败就撤销标记，
  否则这个文档会被永久判定为「已注入」，后续重试全被挡回 ——
  用户看到的是功能毫无反应，而控制台只有一条启动报错。

国内版（`cn.bing.com`）与国际版（`www.bing.com`）在这条路径上的时序不同：
国际版会多做一次 `rdr=1` 重定向，历史上正是这里出了问题。
`npm run verify:intl` 专门覆盖「国际版 + document-start」这个组合。

---

## 接入新引擎 / 各引擎特殊点

新增引擎的步骤：

1. 在 `src/engines/` 新增适配器，并在 `src/meta.ts` 的 `ENGINE_BUILDS` 加一项
   （`displayName` / `slug` / `matches` / 可选 `includes` / `iconFile`）。
2. 视引擎决定要不要实现 `pagination`（偏移参数、0/1 起、每页条数档位、分页线索选择器）；
   需要拼页时再把引擎 id 加进 `load-more.ts` 与 `pagetual-guard.ts` 的 `engines`。
3. 实测校正选择器——**这是最容易出错的一步**，务必在真实结果页上验证。

来源行展示：

- Google / 百度不要直接照抄原站的 cite / 站名 —— 前者可能只有域名或被截断，
  后者可能只给「CSDN博客」这类站名。优先用结构化结果的**目标 URL** 生成
  完整可读地址（协议 + 主机 + 路径，去掉 query / hash），并在 cite 上写
  `title`，保证窄版式换行时仍可查看全量。
- 若目标仍是引擎自己的跳转（Google `/url`、百度 `/link`），才回退到原站展示文本。

Google 额外注意：

- 地区域名不能用 `@match` 穷举（不允许 `google.*` 这种中间通配），
  所以在 `ENGINE_BUILDS.google.includes` 里放正则 `@include`，
  适配器内部再用 `GOOGLE_HOST_RE` 做后缀判定。
- 只接管网页搜索：`isSearchPage` 排除 `tbm=` 与 `udm=` 的非网页垂直搜索。
- 分页是 `start=`（0 起），Bing 是 `first=`（1 起），百度是 `pn=`（0 起）；
  三者共用 `PaginationConfig`，不要在 `strip-to-results` 里写死参数名。
- Google 版**不实现** `captureSession` / `getAccountEntry` / `isSettingsPage` /
  `getSupersededSettings`：不提供账户状态检测、Rewards 或设置页折叠。
  菜单只剩「附加设置」与「搜索设置」（指向当前地区域的 `/preferences`）。
- 验证：`npm run verify:google` 用路由拦截伪造 Google SERP，不依赖网络；
  它覆盖 `<地区域>/search`、`/url?q=` 解码、广告剔除、`start=10` 拼页与负例。
  本机共享代理访问 Google 会触发 `/sorry/index`（HTTP 429），所以没有把
  Google 实时验证纳入默认门禁；网络可用时用 `npm run sample:google` 抓真实页面校准。

百度额外注意：

- 首页首次搜索必须强制整页跳转。百度首页的可见搜索框现在是 AI 输入框
  `#chat-textarea`（经典 `#kw` 是隐藏的虚拟表单），并会走 AJAX 热加载；
  脚本在 `onHomePage` 里用 document 捕获阶段拦截回车、提交和
  `#chat-submit-button` 点击，`location.assign` 到 `/s?wd=…`。
  不拦截的话，首次搜索不刷新文档，脚本没有注入机会。
- 只取 `#content_left .result` 自然结果；`.result-op` 是百科 / AI 直答 / 资讯
  等富卡片，结构与普通结果不同，不混入列表。
- 真实目标地址优先读结果节点的 `mu` 属性（通常已是目标站地址），缺失时才回退
  标题链接；展示来源优先 `.cosc-source-text`。
- 百度把 `html` 的 `font-size` 设成 `100px` 做 rem 布局。重写完成后
  `strip-to-results` 会把 `html.se-root-html` 复位到 `16px !important`；
  删掉这条规则会让整套 rem 尺寸放大数倍。
- `directSettingsMenu: true`：菜单按钮直接打开「附加设置」，不渲染 popup。
  不实现账户、Rewards、站内搜索设置等其余入口。
- 验证：`npm run verify:baidu` 用路由拦截伪造 SERP，覆盖自然结果提取、广告 /
  富卡片剔除、菜单直开设置、`pn=10` 拼页与负例。

---

## 验证体系

`scripts/` 下分两类：**离线快照**（不依赖网络、断言最细）与
**实时站点**（真实必应、能发现线上结构变化）。两者互补，缺一不可。

| 命令 | 覆盖什么 |
| --- | --- |
| `npm run verify:strip` | 离线快照，浅色。重写结构、过滤全流程、样式共存、跨源共享、永页机退出 |
| `npm run verify:strip -- --dark` | 同上，深色 |
| `npm run verify:live` | 实时必应，默认直连（→ `cn.bing.com`） |
| `npm run verify:start` | 实时 + `--document-start`（模拟 Tampermonkey 注入时机） |
| `npm run verify:intl` | 实时 + `--proxy` + `--document-start`（→ `www.bing.com`） |
| `npm run verify:www4` | 同上，换备用入口 `www4.bing.com` |
| `npm run verify:responsive` | 桌面版式：不同窗口宽度下布局一致，SHOW MORE 始终就位 |
| `npm run verify:pagination` | 拼页状态：旧页码栏已移除，序号随 `first=` 连续 |
| `npm run verify:google` | Google 离线验证：地区域名、网页搜索识别、SERP 重写、`start=` 拼页、无账户入口 |
| `npm run verify:baidu` | 百度离线验证：首页首搜整页跳转、自然结果提取、菜单直开附加设置、`pn=` 拼页、根字号复位 |
| `npm run verify:switch` | 联动：同伴产物检测、切换菜单内容与当前引擎排除、伪造登记被忽略、快捷切换开关（含会话中途即时生效） |
| `npm run verify:sync` | 附加设置跨脚本互通：继承、三家收敛、时间戳裁决、升级场景、畸形登记表 |
| `npm run verify:session` | 账户会话检测（桌面顶栏） |
| `npm run verify:settings` | 附加设置面板与设置页折叠 |
| `npm run verify:sanitize` | 链接净化单测（不起浏览器） |
| `npm run verify:artifacts` / `release:bing` / `release:google` / `release:baidu` | 按引擎的产物自检与发版前检查 |
| `npm run verify:all` | 全部引擎的离线验证 + 实时 Bing document-start |

三条经验值得记住：

- **`--document-start` 必须跑。** post-load 注入时 `head` / `body` 早已存在，
  测不出「文档树还没建立就去访问它」这类问题 —— 而线上正是这么挂的
  （国际版整页无反应就是这么来的）。
- **`--proxy` 与 `--host` 都要跑。** 必应按 IP 分流、又有多个等价入口，
  一版的时序问题另一版不一定复现。
- **所有验证统一在本机 Obscura 中运行**（路径在 `scripts/lib/browser.mjs`，
  改浏览器只改这一处）。启动方式是 `obscura serve --ready-file <临时文件>`：
  就绪文件里带真实的 host / port / pid，读到再连 CDP，不靠猜端口。
  驱动用 `playwright-core` 的 `connectOverCDP()`；它现在是仓库的
  **devDependency**（`npm install` 即装好），不再从外部工作区的绝对路径加载。
  本地验证页需要 `--allow-private-network`。
- **Obscura 0.2.x 的能力边界要记住**：不产生新标签页、`:focus` / `:hover`
  的 CSS 匹配不可靠、`getComputedStyle().userSelect` 为空、
  表单控件的 border 简写不解析 `var()`。`verify-strip` 已按这些限制
  跳过对应视觉断言，其它 DOM / 网络 / 重写断言仍然有效。
- **`browser.close()` 可能等不到回执。** 页面已全部关闭、服务仍在，
  但 `Browser.close` 命令偶尔不 resolve，脚本就卡在最后一行不退出。
  `scripts/lib/browser.mjs` 因此给关闭加了 10 秒上限，超时直接杀掉
  Obscura 服务进程；关闭属于收尾，不能让它拖住整轮验证。

---

## 当前进度

### 已实现：结果页重写（`strip-to-results`）

把 Bing 结果页替换为「搜索框 + 干净结果列表」：

- 清空原站**内容**（顶栏、页脚、侧栏、广告、Copilot 面板、浮层），
  但**不动它的样式表** —— 见下方「与必应样式表共存」
- 用 `EngineAdapter` 解析结果为结构化数据，**不复用任何原站节点**
- 从零构建 `se-*` 结构：标题 / 来源 URL / 摘要三层
- 解析 Bing 跳转链接 `bing.com/ck/a`，还原为真实地址
- 不再渲染页码栏。只从原站读出**每页条数 / 当前页 / 总页数**作为状态，
  下一页地址由本脚本按 `first=` 自己拼（原站的 class 名、aria-label、
  甚至有没有 href 都随地区与实验变化，不可靠）；抓取与追加见「拼页：加载更多」
- 顶部直答区逐项甄别后保留（剔相关搜索、剔内联样式、剔合规链接）
- 补一个搜索框（原站搜索框随重写移除，详见下方「已知取舍」）

实测（真实 Bing 快照 + 本机 Obscura）：DOM **378 → 56 节点**，10 条结果全保留，
原站元素与 `li.b_algo` 残留均为 0，跳转链接残留 0。

序号是**全局**的：第 2 页的第一条是第 11 条结果，不从 01 重数；
页头只显示已加载条数，不再有「第几页」。详见「拼页：加载更多 → 序号」。

### 已实现：结果过滤（`filter-store` + `filter-panel`）

从页头「菜单 → **附加设置** → 结果过滤」打开的浮层里，按**域名**配置处理方式
（早期版本这里是菜单里的独立入口「结果过滤设置」，重构后收进附加设置）：

| 方式 | 表现 |
| --- | --- |
| 加「已排除」标签 | 结果照常显示、可正常跳转，只在标题文字**之前**加一个描边小标签 |
| 隐藏该结果 | 结果**不删除**：保留原序号与位置，标题区灰字显示「该结果已隐藏」，摘要收起 |

隐藏项可以**单击恢复**：点击后拿回链接、摘要与全部样式，
与从未被隐藏过的条目**逐字段一致**（这一点由验证脚本逐项比对，而非目视）。

几个设计决定：

- **按站点归并，只留注册域名**。规则统一收敛成两段（`csdn.net`）：
  用户粘贴 `https://blog.csdn.net/xxx` 或写 `post.csdn.net`，
  存下来的都是 `csdn.net`，因此同一个站点的任意子域共用一条规则，
  不必为 `blog.` / `www.` / `post.` 分别配置。
  例外是一份**多段后缀**名单（`dpdns.org`、`us.kg`、`qzz.io`、`xx.kg`、
  `eu.org`、`de5.net`、`ggff.net`、`finegear-sg.me`、`eu.cc`）——
  这些后缀本身由两段组成，真正的注册域名是它的上一层，
  所以保留三段（`xxx.xxx.xxx`）。
- **输入容忍度高**。直接粘贴完整结果地址也能识别，
  自动剥掉协议、路径、端口、`user@`；不像域名的输入会被拒绝且给出可见提示。
- **改动即时生效，不设「保存」按钮**。域名列表本身就是最终状态；
  每次改动写回存储并整表重建结果列表 —— 过滤是全局性改动，
  重建后序号与隐藏态统一重算，比逐条打补丁更不容易留下不一致。
- **读取时重放规范化**。规范化规则会随版本变化，
  所以 `getRules()` 读出来会再规范化一次并合并去重，
  而不是把不符合当前规则的旧数据当脏数据丢掉 ——
  否则用户升级后会发现规则凭空消失。
- **规则存脚本级存储（`GM_getValue` / `GM_setValue`），而不是 `localStorage`**。
  这是**用户级**偏好，要跨会话保留，与页面级状态（如查询词回填）不是一回事。
  更要紧的是**跨源**：必应按 IP 分流，`cn.bing.com` 与 `www.bing.com`
  是两个源，而 `localStorage` 按源隔离 —— 用它会导致
  「在 cn 配好的屏蔽项，到 www 上看不到、改不动、也不生效」。
  脚本级存储是同一个脚本的所有 `@match` 共用一份，正好对症，
  为此多两条 `@grant` 是值得的（早期为省权限而用 `localStorage`，是个判断失误）。
  `localStorage` 保留作**回退**（不在脚本管理器里运行时，如控制台调试与
  本仓库的验证脚本）与**迁移**（旧版本只写 localStorage，
  首次读到共享存储「从未写过」时搬过去，升级后规则不会消失）。
  已知限制：跨标签实时同步没做，改动在下一次重写时生效。
- **单击恢复用事件委托**。条目会被增量追加（加载更多）与整表重建（改规则），
  逐条绑定必然漏掉后来者，所以监听器挂在根容器上、走捕获阶段。
- **与必应样式表共存，而不是把它关掉**。必应的通用选择器会盖掉我们新写的
  元素（实测面板里的输入框被染成 `#444` 文字配 `#ddd` 边框，暗色下尤其明显）。
  曾经的做法是把原站样式表整体 `disabled`，但那个做法**已经回退** ——
  代价远大于收益：
  - 会连带关掉**别的脚本**的样式 —— 它注入的 CSS 与必应样式表同在一个文档里，
    `disabled` 按表操作，不区分是谁写的。本项目自己也曾因为这个，
    把东方永页机的侧边工具条一起弄坏过（永页机现在被主动停用，但这条推论适用于任何第三方脚本）；
  - 会让**原本靠原站 CSS 隐藏的元素全部显形**。实测必应会往 body 插
    `div.overlay-dimmer`（`position:fixed`、`z-index:9998`、`pointer-events:auto`、
    铺满视口），它只靠必应样式表里的 `.b_hide { display:none }` 才不显示 ——
    CSS 一禁，它就成了全屏点击拦截层，整页点不动。
  现在改为两个更精确的手段：
  1. 我们的控件配色由**自己的 `!important`** 兜底（只写自己的类名，
     绝不波及第三方）；
  2. 必应确实不该出现在重写页上的 UI（选中文字的 QuickSearch 浮窗、
     重写后被脚本插回的顶栏页脚与遮罩）用**按 id 精确命中**的规则隐藏，
     清单刻意不含 `#b_results` / `.b_pag` —— 原站结果区是隐藏的数据源，
     其中的分页还是判断「有没有下一页」的线索（见 `watchSourcePagination`）；
  3. 外链样式表里的规则**只有线上能复现**，别指望本地快照。必应有一条
     `a:hover` 下划线规则：鼠标直接压在标题上时会与我们的 2px 渐变线叠加，
     看起来「悬停标题比悬停条目的其他位置更粗」，而快照里的 `/rp/…css`
     是相对路径、加载不到，计算样式两边完全一致，问题隐身。修法是
     `#se-root .se-link(:hover/:focus) { text-decoration: none !important }`
     —— 光靠 `.se-link` 自身的 `text-decoration: none` 特异性不够。
- **过滤浮层挂在 `#se-root` 里，不挂 `document.body`**。必应国际版自带一个
  MutationObserver，会把 body 下它不认识的子节点直接摘掉 —— 浮层挂到 body 后
  几毫秒就被删除：面板「打开又消失」，连关闭回调都没触发过，
  用户看到的就是「过滤面板打不开」。挂进我们自己的根容器即绕开该守卫。

验证覆盖（`verify:strip` 的「结果过滤」段）：
浮层开合与增删改、无效输入拦截、同域名去重、
badge 标签位置与结果完好性、hide 保留序号与灰字占位、
单击恢复、恢复后与普通条目逐字段一致、规则跨刷新持久化；
以及「样式共存」：原站样式表一个都不许被禁用、浮层宿主必须是 `#se-root`、
控件配色仍必须是我们自己的令牌、必应选中浮窗必须被隐去。

还有一条**跨源共享**专项：用两个端口扮演两个源（端口也是源的一部分），
配一份可携带的存储桩模拟脚本级存储，断言 A 源配的规则
在 B 源能列出、能生效，且 B 源自身的 `localStorage` 始终为空 ——
证明规则确实走的是共享存储，而不是碰巧同源。

### 附加设置跨脚本互通

「附加设置」里的四项配置 —— 净化链接、自动加载更多结果、快捷切换、
结果过滤规则 —— 在三个产物之间**通用**：在任意一家改，其余两家不用再改就能看到并生效。

**为什么不能靠存储本身**：`GM_getValue` / `GM_setValue` 按脚本实例隔离，
三个产物读不到彼此的值（同一条限制，见上一节）；`localStorage` 又按源隔离。

**怎么做**：复用「同页共现」这条通道（`core/sync-channel.ts`）。

1. 每个产物启动时把**自己的**配置连同「最后写入时刻」发布到页面 window
   （`features/config-sync.ts` 的 `publishAllConfig`，在 `index.ts` 里
   **不区分本页是否归本引擎管**，与联动登记同位置）；
2. 真正接管页面的那个产物，在功能读取配置**之前**
   （`runner.ts` 拿到结果容器之后）从窗口里挑出最新的一份采纳进自己的存储
   （`applySyncedConfig`）。

采纳只发生在接管页面的产物里 —— 同伴页面上产物只发布、随即退出，
所以真实旅程是「在 Bing 配好 → 打开 Google 页 → 打开百度页」。

**裁决是全序的，且与「我是谁」无关**（否则三家会各说各话）：

| 步骤 | 规则 | 为什么 |
| --- | --- | --- |
| 1 | 时间戳大者胜 | 用户在三家分别改过时，以最后一次为准 |
| 2 | 时间戳相同 → 按 `ENGINE_IDS` 次序 | 保证同一页面上所有产物算出同一个赢家 |
| 3 | 三份都还是 0（升级上来）→ 先看内容谁非默认 | 否则 Bing 的出厂默认会盖掉 Google 真的开过的开关 |

第 3 条是**升级场景的回归点**：刚升级时三份配置都没有时间戳，
若直接按引擎顺序硬挑，用户的真实设置会凭空消失。
判断「非默认」时注意 `quickSwitch` 的默认值是 **true**（其余为 false），
所以它要判 `=== false` 才算改过 —— 漏掉这条会让「只关了快捷切换」的设置
被当成未改动而覆盖掉。

**时间戳只在「用户改动」时推进**（`setSetting` / `setRules`），
导入对家配置时带的是**对家那份的值**，不是 `Date.now()` ——
否则每家每次进页都把自己刷成最新，三家永远互相覆盖，收敛不了。

**⚠️ 共享存储可用时它就是时间戳的唯一来源，不能退回 `localStorage`。**
`localStorage` 按源共享，同一页面上三个产物会读到同一个值，
时间戳失去区分度；实测表现为「全新的 Google 用默认值盖掉了 Bing 的真实设置」。

**边界**：同步发生在**页面加载时**，改动要等下次进入某个引擎的搜索页才传过去
（与过滤规则「跨标签实时同步没做」一致）。只同步数据，不同步「谁该生效」。

验证：`npm run verify:sync`，用三份产物 + 三套独立 GM 存储桩跑，
覆盖继承、收敛、注入顺序无关、时间戳裁决、升级场景、单产物、
畸形登记表、以及净化链接端到端生效。

### 已实现：产物联动（切换引擎）

页头的「切换」用当前关键词换一家 dotSearch 引擎再搜一次。
只装了单个版本时按钮不出现；装了多个时只列检测到的那些，且不含当前引擎。
检测方式、权限面与边界见「架构约定 → 产物联动：切换引擎」。
`npm run verify:switch` 覆盖四种组合（多版本 / 单版本 / 全无 / 登记被篡改）。

「附加设置」里有「快捷切换」开关（默认**开启**）控制这个入口是否显示：

- 关闭后只是**不渲染**「切换」按钮，登记与检测照常进行，没有任何别的行为变化；
- 面板里的改动**即时生效**（`QUICK_SWITCH_EVENT`，见 `settings-store`），
  不必刷新 —— 用户就站在页头上，看不到按钮变化会以为没生效；
- 「切换」用**自己独立的一组清理函数**（`switchCleanups`），
  关闭时只撤它自己的 document 级监听器，不能连带清掉菜单那份；
- 默认开启是因为该入口在加开关之前一直显示，默认关等于升级后把它拿走。

### 已知取舍

原站搜索框位于 `#b_header`，会随重写一起消失，其 `pushState` 换词机制也随之失效。
因此重建了搜索框并改用 `location.assign` 整页跳转——每次搜索都会整页加载，
牺牲了 SPA 的即时性，换来脚本能稳定重新初始化。

### 视觉风格：瑞士风格（已完成首版）

采用 International Typographic Style，用排版本身建立层级而非装饰：

**设计决策**

| 维度 | 做法 |
| --- | --- |
| 网格 | 左栏等宽序号（01/02…）+ 右栏内容， 强列对齐 |
| 字体 | Helvetica 系无衬线；序号与来源 URL 用等宽字体区分层级 |
| 色彩 | 纯黑白 + 唯一引擎强调色：Bing 旧标绿 `#008373` / Google 蓝 `#4285F4` / 百度 Logo 蓝 `#2529D8`，全站仅此一色 |
| 分隔 | 细规则线切割条目，**不用卡片阴影** |
| 留白 | 大间距是版面组成，不是浪费 |
| 拒绝 | 无圆角、无阴影、无渐变、无悬浮抬升 |

DOM 结构相应调整：新增 `se-num` 序号栏、`se-body` 内容栏、`se-masthead` 页头
（品牌方块 + 查询词大字 + 结果计数，以 3px 粗规则线收束）；来源 URL 移至标题之上，
即瑞士风格典型的元信息前置手法。

**深色模式**：跟随系统 `prefers-color-scheme`，深色下强调色提亮（Bing `#2ec4a6` / Google `#8ab4f8` / 百度 `#7d83ff`）保证对比度。
两种模式均已截图实测。

验证：

```bash
npm run verify:all              # 离线（浅色 + 深色）+ 实时，一次跑完
npm run verify:strip            # 离线快照，浅色
npm run verify:dark             # 离线快照，深色
npm run verify:live             # 实时站点，5 个查询词（需联网）
npm run verify:start            # 实时站点，按 document-start 注入
npm run verify:intl             # 实时站点，走代理打国际版（www.bing.com）
npm run verify:www4             # 实时站点，打备用入口 www4.bing.com（走代理）
npm run sample                  # 重新抓取离线快照
```

`verify:strip` 用抓取下来的 Bing 快照，不依赖网络，断言最细；
`verify:live` 连真实 Bing 跑多个查询词，用来发现线上结构变化。
两者互补。

**三个实时模式/开关值得单独说明**，它们各自覆盖一类真实故障：

- `--document-start` —— 用 `addInitScript` 注入，精确模拟 Tampermonkey 的
  `@run-at document-start`（脚本早于文档树执行）。必须跑这个模式：
  post-load 注入时 `document.head` / `body` 早已存在，
  测不出「文档树还没建立就去访问它」这类问题 —— 而线上正是这么挂的。
- `--proxy` —— 必应按 IP 分流：直连落到 `cn.bing.com`（中国版），
  经本机 7890 代理落到 `www.bing.com`（国际版；可用 `SE_PROXY` 覆盖）。
  国际版会多做一次 `rdr=1` 重定向，时序与国内版不同，历史上出过
  启动即崩、整个增强功能无反应的故障，因此国际版也要单独跑。
- `--host=<域名>` —— 换搜索入口，默认 `www.bing.com`。
  **测备用子域必须用这个开关**：默认的 www 测不出站点识别逻辑的漏洞，
  而 www4 当初正是因为识别白名单里没有它，导致脚本静默退出、
  整个增强都不生效。每个入口各用一份独立的配置目录，
  免得 Cookie 互相干扰地区判定。

两个开关可以叠加（`npm run verify:intl` 就是「国际版 + document-start」）。

所有验证脚本统一在本机 **Obscura** 中运行，
路径与启动方式收敛在 `scripts/lib/browser.mjs`，改浏览器只需改这一处。

实时验证用**持久化配置目录**（`.build/obscura-profile`，即 Obscura 的
`--storage-dir`）：默认的临时 profile 每次都是「新访客」，而 Bing 对首次访问会做一次
带 `rdr=1` 的重定向，把已重写好的 DOM 整个冲掉。保留 Cookie 后
即表现为回访用户，与真实使用一致。需要干净的初次访问时删掉该目录即可。

### 下一步

精修方向：字距与比例微调、中文排版优化、favicon 提取、
搜索结果高亮关键词、宽屏多列布局等。

过滤功能后续可做：按标题/摘要关键词过滤（不止域名）、
规则的导入导出、命中规则时的数量提示。

## 说明

- 打包产物通过 `banner` 注入 `==UserScript==` 头，版本号从 `package.json` 读取，**改版本只需改 `package.json`**。
- GM API 不可用时会自动回退：样式改插原生 `<style>`，
  过滤规则改读写 `localStorage`，都不报错（控制台调试、验证脚本走的就是这条路径）。
- 需要远程接口时记得在 `meta.ts` 的 `GRANTS` 里补 `@connect`。

## License

MIT
