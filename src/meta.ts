/**
 * 单一元信息来源（source of truth）
 *
 * 这个文件会被 `scripts/build.mjs` 单独打包并导入，
 * 用来生成 UserScript 的 `// ==UserScript==` 头部。
 * 因此：只能有纯数据导出，不要 import 任何带副作用的模块。
 */

/**
 * 引擎标识。清单本身放在 `engines/ids.ts`：
 * 运行时模块（presence / 类型）只该带走那一行数组，
 * 而不是把这个文件里所有匹配规则一并打进产物。
 */
import { ENGINE_IDS } from './engines/ids.js';

export { ENGINE_IDS };

/**
 * 注入页面的脚本权限。
 *
 * - `GM_addStyle`    注入样式表。
 * - `GM_getValue` / `GM_setValue`
 *   过滤规则与附加设置的持久化。**必须用脚本级存储而不是 localStorage**：
 *   搜索引擎会按域名/IP 分化（Bing 的 cn / www，Google 的各国域名），
 *   而 localStorage 按源隔离 —— 用它会导致「在一个域名配好的规则
 *   到另一个域名看不到也不生效」。脚本级存储跨源共享，正好对症。
 *
 * 早前移除 GM_getValue / GM_setValue 是判断失误（当时只考虑了数据量与权限面，
 * 漏了跨源这一条）；用户反馈配置不互通后改回。
 * 其余权限（GM_registerMenuCommand / GM_openInTab 等）仍不需要。
 *
 * `GM_cookie` 曾用于搜索隐私增强的 Cookie 清理，该能力已整体移除
 * （真机效果不佳），相应权限一并撤销 —— 少一个敏感权限，
 * 安装时的授权提示也更少。
 *
 * `unsafeWindow` 仅用于一处：在页面上下文里置位 `initedPagetual`，
 * 让东方永页机检测到后自行退出（它的单例标记挂在页面 window 上）。
 * 沙箱内的 `window` 与页面 window 不是同一个对象，不申请这个权限
 * 就只能清理它的界面、无法阻止它初始化。
 */
export const GRANTS = ['GM_addStyle', 'GM_getValue', 'GM_setValue', 'unsafeWindow'] as const;

/**
 * 各引擎的构建信息。
 *
 * 项目从「一个脚本兼容多引擎」改为「**每个引擎一个独立脚本**」：
 * 每个引擎有自己的 @match 集合与产物名，安装后互不干扰。
 * 共享的只有 core / types / 通用 features，它们由同一份源码编译。
 *
 * 新增引擎时在这里加一项：产物名、脚本体名、注入规则一次配齐。
 * 构建侧只需 `npm run build -- --engine=<id>`。
 */
export interface EngineBuild {
  /** 脚本体名，形如「dotSearch for Bing」 */
  displayName: string;
  /** 产物文件名中的引擎片段（dotSearch-<slug>.user.js） */
  slug: string;
  /** 该引擎生效的 @match 规则 */
  matches: string[];
  /**
   * 额外的 @include 规则（Tampermonkey 支持正则形式）。
   * 用于 Google 这类域名后缀无法用 @match 穷举的引擎。
   */
  includes?: string[];
  /** 脚本管理器列表里显示的图标文件名（assets/icon/ 下），缺省为项目主标识 dotsearch.svg */
  iconFile?: string;
}

/**
 * 注入规则按引擎拆开写，产物再按需拼装。
 *
 * 这样「本引擎要管哪些页面」与「联动需要出现在哪些页面」是两件事，
 * 产物头部不必复制一遍长列表，读的人也能一眼分清。
 */

/**
 * 必应的搜索前端。
 *
 * ⚠️ 第一条通配已覆盖必应的**全部**搜索前端：
 * www / cn / www2 / www4 …（以及以后新增的别名），
 * 因此**新增备用子域在功能上不需要改这里**。
 * 实测 www3 / www5 / www6 会 302 回 cn.bing.com 首页，构不成入口。
 *
 * 后两条相对通配是冗余的，保留是因为它们是**实际验收过、也希望用户用到**
 * 的入口：写出来既方便阅读排查，也让「脚本会在哪些站点上跑」
 * 在头部一目了然，不必去推导通配的语义。
 *
 * 真正决定「这个站点算不算必应搜索页」的是 engines/bing.ts 的
 * isBingHost（后缀判定）—— 那才是曾漏掉 www4、导致脚本静默退出的地方；
 * @match 只是**注入**门槛，两者缺一不可。
 */
const BING_SEARCH_MATCHES = [
  '// @match        *://*.bing.com/search*',
  '// @match        *://cn.bing.com/search*',
  '// @match        *://www4.bing.com/search*',
];

/**
 * 必应设置页：脚本会在这里折叠已被取代的设置项。
 *
 * 用通配覆盖全部子域（cn / www2 / www4 …），
 * 与搜索页保持一致 —— 各入口的设置页是等价的，
 * 只给 www 加规则会导致「换个域进来就看不到折叠」。
 * 只有必应产物需要它。
 */
const BING_SETTINGS_MATCHES = ['// @match        *://*.bing.com/account/general*'];

/**
 * Google 的常见地区入口。
 *
 * 列出它们方便阅读与排查；真正的兜底是 GOOGLE_SEARCH_INCLUDE 正则。
 * Google 的地区域名远不止这些，@match 无法用 `google.*` 通配
 * （@match 不允许把 * 放在域名中间），所以必须补一条正则。
 */
const GOOGLE_SEARCH_MATCHES = [
  '// @match        *://www.google.com/search*',
  '// @match        *://www.google.com.hk/search*',
  '// @match        *://www.google.co.jp/search*',
  '// @match        *://www.google.co.uk/search*',
  '// @match        *://www.google.com.tw/search*',
  '// @match        *://www.google.com.sg/search*',
  '// @match        *://www.google.de/search*',
  '// @match        *://www.google.fr/search*',
];

/** Google 的地区域名兜底（同时也是联动登记用的规则） */
const GOOGLE_SEARCH_INCLUDE =
  '// @include      /^https?:\\/\\/(?:www\\.)?google\\.[a-z]{2,3}(?:\\.[a-z]{2})?\\/search(?:[\\/?#]|$)/';

/** 百度的搜索结果页（含裸域 /s） */
const BAIDU_SEARCH_MATCHES = [
  '// @match        *://www.baidu.com/s*',
  '// @match        *://baidu.com/s*',
];

/**
 * 百度首页。
 *
 * 首页本身没有结果列表，注入它是为了在首次搜索走 AJAX 之前
 * 拦截提交并强制整页跳到 /s。只匹配根路径 / index.html / 查询串，
 * 不把脚本铺到百度的其它子页面。只有百度产物需要它。
 */
const BAIDU_HOME_INCLUDES = [
  '// @include      /^https?:\\/\\/(?:www\\.)?baidu\\.com\\/(?:[?#]|index\\.html(?:[?#]|$)|$)/',
];

/**
 * 联动登记用的注入规则（见 `core/presence.ts`）。
 *
 * 用户脚本之间读不到彼此的存储，产物只能在**同一个页面上同时运行**
 * 时才能互相看见。因此每个产物都要在**其它引擎的搜索结果页**上
 * 注入一次：在那里只登记「本引擎可用」，随即退出，不重写、不注入样式。
 *
 * 只为登记而注入，所以只覆盖搜索结果页 —— 设置页、首页不参与。
 * 这会让脚本头部的可访问域名变多，但那是「切换」能列出真实已安装版本
 * 的唯一办法；没有这一步就只能靠猜。
 */
export const PEER_INCLUDES: Record<string, string> = {
  bing: '// @include      /^https?:\\/\\/(?:[a-z0-9-]+\\.)*bing\\.com\\/search(?:[\\/?#]|$)/',
  google: GOOGLE_SEARCH_INCLUDE,
  baidu: '// @include      /^https?:\\/\\/(?:www\\.)?baidu\\.com\\/s(?:[\\/?#]|$)/',
};

export const ENGINE_BUILDS: Record<string, EngineBuild> = {
  bing: {
    displayName: 'dotSearch for Bing',
    slug: 'bing',
    iconFile: 'dotsearch-bing.svg',
    matches: [...BING_SEARCH_MATCHES, ...BING_SETTINGS_MATCHES],
    // 联动登记：其它引擎的搜索页，只登记、不接管
    includes: [PEER_INCLUDES.google!, PEER_INCLUDES.baidu!],
  },

  google: {
    displayName: 'dotSearch for Google',
    slug: 'google',
    iconFile: 'dotsearch-google.svg',
    matches: [...GOOGLE_SEARCH_MATCHES],
    /*
     * 第一条是本引擎自己的地区域名兜底；
     * 其余是联动登记（其它引擎的搜索页，只登记、不接管）。
     */
    includes: [
      GOOGLE_SEARCH_INCLUDE,
      PEER_INCLUDES.bing!,
      PEER_INCLUDES.baidu!,
    ],
  },

  baidu: {
    displayName: 'dotSearch for Baidu',
    slug: 'baidu',
    iconFile: 'dotsearch-baidu.svg',
    matches: [...BAIDU_SEARCH_MATCHES],
    /*
     * 第一条是百度首页的首搜拦截；其余是联动登记
     * （其它引擎的搜索页，只登记、不接管）。
     */
    includes: [
      ...BAIDU_HOME_INCLUDES,
      PEER_INCLUDES.bing!,
      PEER_INCLUDES.google!,
    ],
  },
};

/** 默认构建的引擎 */
export const DEFAULT_ENGINE = 'bing';

/** 原 MATCHES_ACTIVE 的等价视图（保留给调试与文档引用） */
export const MATCHES_ACTIVE = ENGINE_BUILDS[DEFAULT_ENGINE]!.matches;

/** 本地开发服务地址，需与 scripts/serve.mjs 的端口一致 */
export const DEV_SERVER = 'http://127.0.0.1:8777';

/**
 * 产物文件名。
 *
 * 单一来源：构建脚本、本机安装地址、正式下载地址都从这里取，
 * 避免改名时漏掉某一处 —— 那会得到一条指向 404 的安装链接。
 */
export function artifactFor(engine: string = DEFAULT_ENGINE): string {
  const build = ENGINE_BUILDS[engine];
  if (!build) throw new Error(`未知引擎：${engine}`);
  return `dotSearch-${build.slug}.user.js`;
}

/** 默认引擎的产物名（兼容既有引用） */
export const ARTIFACT = artifactFor();

/** 项目主页（GitHub 仓库），三处 URL 都由它派生 */
const REPO = 'https://github.com/alt021/dotSearch';

/**
 * 仓库内文件的 jsDelivr 公共 CDN 前缀。
 *
 * raw.githubusercontent.com 在部分网络下会间歇性加载失败（图标偶发不显示），
 * 因此图标、更新地址与下载地址统一走 jsDelivr。
 * 路径格式：`gh/<user>/<repo>@<branch>/<path>`。
 */
const CDN = 'https://cdn.jsdelivr.net/gh/alt021/dotSearch@main';

/**
 * 各引擎的脚本图标地址。
 *
 * 项目文档与 lockup 保持瑞士红主标识；具体产物按引擎换点色：
 * Bing 用旧标绿点，Google 用品牌蓝点，百度用 Logo 蓝，未指定者沿用主标识。
 */
export function iconFor(engine: string = DEFAULT_ENGINE): string {
  const build = ENGINE_BUILDS[engine];
  if (!build) throw new Error(`未知引擎：${engine}`);
  return `${CDN}/assets/icon/${build.iconFile ?? 'dotsearch.svg'}`;
}

export const META = {
  namespace: REPO,
  homepage: REPO,
  supportURL: `${REPO}/issues`,
  /** 正式发布地址（jsDelivr 只缓存仓库内文件；dist 需在仓库中才会生效） */
  downloadURL: (artifact: string) => `${CDN}/dist/${artifact}`,
  /**
   * 脚本图标（脚本管理器的列表里显示的那一枚）。
   *
   * 早期借用了必应自己的青色 favicon —— 于是「脚本列表里的图标」与
   * 「页头品牌」是两套互不相干的视觉，页头是色块、图标却是必应的。
   * 现在统一为项目自己的 mark：纯黑 + 引擎强调色，透明底，无底板。
   *
   * 图标文件由 `ENGINE_BUILDS[id].iconFile` 决定，缺省指向项目主标识
   * `assets/icon/dotsearch.svg`。与 @downloadURL 共用同一个 CDN 前缀；
   * 这个文件**是源码、
   * 会随仓库提交**，所以推送后即可取到；深色底用的反白版是
   * `dotsearch-reverse.svg`（脚本管理器侧没有深色变体这个说法，故头部只用正版）。
   * Bing 版使用 `dotsearch-bing.svg`（绿点），Google 版使用
   * `dotsearch-google.svg`（蓝点），百度版使用 `dotsearch-baidu.svg`
   * （Logo 蓝）；项目文档仍用红点主标识。
   */
  icon: iconFor(),
  runAt: 'document-start',
  noframes: true,
} as const;

export interface MetaOptions {
  version: string;
  description: string;
  /**
   * 目标引擎。决定脚本体名、@match 与产物名。
   * 缺省为 DEFAULT_ENGINE（必应）。
   */
  engine?: string;
  /**
   * 开发模式：把 @updateURL / @downloadURL 指向本机服务。
   * 这样 Tampermonkey 装上后能自动跟随本地重建，且不会去请求尚未存在的 GitHub 地址。
   */
  dev?: boolean;
}

/**
 * 生成注入到产物顶部的 UserScript 头部。
 *
 * @name 用「dotSearch for <引擎>」而不是统一叫 dotSearch：
 * 这样多个引擎的脚本可以**同时安装**在同一个脚本管理器里，
 * 彼此不会因为同名而互相覆盖或触发错误的自动更新。
 */
export function buildMetaBlock(pkg: MetaOptions): string {
  // 开发版附加 -dev 后缀，便于与正式版区分并触发 Tampermonkey 更新
  const version = pkg.dev ? `${pkg.version}-dev` : pkg.version;

  const engineId = pkg.engine ?? DEFAULT_ENGINE;
  const build = ENGINE_BUILDS[engineId];
  if (!build) throw new Error(`未知引擎：${engineId}`);

  const artifact = artifactFor(engineId);
  const remote = META.downloadURL(artifact);

  return [
    '// ==UserScript==',
    `// @name         ${build.displayName}${pkg.dev ? ' (Dev)' : ''}`,
    `// @version      ${version}`,
    `// @description  ${pkg.description}`,
    '// @author       AmeXE2',
    `// @namespace    ${META.namespace}`,
    `// @homepageURL  ${META.homepage}`,
    `// @supportURL   ${META.supportURL}`,
    // 开发模式下以本机服务为准，避免 Tampermonkey 校验 404 的远端地址
    `// @downloadURL  ${pkg.dev ? `${DEV_SERVER}/${artifact}` : remote}`,
    ...(pkg.dev ? [`// @updateURL    ${DEV_SERVER}/${artifact}`] : [`// @updateURL    ${remote}`]),
    `// @icon         ${iconFor(engineId)}`,
    ...build.matches,
    ...(build.includes ?? []),
    ...GRANTS.map((g) => `// @grant        ${g}`),
    `// @run-at       ${META.runAt}`,
    ...(META.noframes ? ['// @noframes'] : []),
    '// ==/UserScript==',
    '',
  ].join('\n');
}
