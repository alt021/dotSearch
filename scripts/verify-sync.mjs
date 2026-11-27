/**
 * 附加设置跨脚本互通的验证。
 *
 * ## 被测的事实
 *
 * 「附加设置」里有三样配置：净化链接、自动加载更多结果、结果过滤规则。
 * 它们在三个独立产物（Bing / Google / 百度）里各存一份脚本级存储，
 * 而脚本级存储**按脚本实例隔离**。本项验证盯着：
 *
 *   1. 在 A 引擎里配好的东西，换到 B / C 引擎**不用再配**就能用；
 *   2. 三家最终收敛到同一份内容（不是各说各话）；
 *   3. 没改过的那家（出厂默认）不会盖掉改过的那家（升级场景）；
 *   4. 只装一个产物、或页面把登记表改坏时，本机配置原样可用；
 *   5. 同步过来的「净化链接」**真的作用于页面**（地址栏被净化）。
 *
 * ## 为什么每家用各自的页面
 *
 * 同步的采纳只发生在**接管页面的那个产物**里（见
 * `core/runner.ts` 的 `applySyncedConfig` 调用点）；同伴页面上
 * 产物只发布、随即退出。因此真实旅程是
 * 「在 Bing 页配好 → 打开 Google 页 → 打开百度页」，
 * 每打开一家，那一家的产物才接管并采纳。验证按这个顺序走，
 * 每个引擎喂一个带自己结果容器的页面。
 *
 * ## 怎么忠实模拟「三个独立脚本」
 *
 * 真机上 `GM_getValue` / `GM_setValue` **按脚本实例隔离**，
 * 三家唯一共用的是 `unsafeWindow`（页面 window）。
 * 因此每个产物都用
 *   `new Function('GM_getValue','GM_setValue','GM_addStyle','unsafeWindow', src)`
 * 注入，把**各自那份**存储函数作为参数传进去（词法作用域只对该次调用生效），
 * 而 `unsafeWindow` 传同一个页面 window —— 正好复刻「存储隔离 + 窗口共用」。
 * 三份存储在 Node 侧跨访问累积，相当于真机上的持久存储。
 *
 *   node scripts/verify-sync.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { launchObscura } from './lib/browser.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const bingSample = join(root, '.build', 'bing-live.html');

if (!existsSync(bingSample)) {
  console.error(`找不到样例 HTML：${bingSample}`);
  console.error('请先抓取 Bing 结果页（npm run sample）。');
  process.exit(2);
}

const bingHtml = readFileSync(bingSample, 'utf8');

/*
 * Google / 百度的页面用最小桩：只需要各自的结果容器选择器在场，
 * 才能让对应产物"接管本页"、走到采纳那一步。
 * 采纳发生在功能执行之前，与页面内容是否完整无关。
 */
const googleHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>test - Google 搜索</title></head><body>
  <div id="search"><div id="rso"></div></div>
</body></html>`;

const baiduHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>test - 百度搜索</title></head><body>
  <div id="content_left"></div>
</body></html>`;

const PAGES = { bing: bingHtml, google: googleHtml, baidu: baiduHtml };

const metaModule = await import(
  `file://${join(root, '.build', 'meta.mjs').replace(/\\/g, '/')}`
);

/** 读出某引擎产物并去掉 UserScript 头（模拟 Tampermonkey 注入的是主体） */
function loadBundle(engine) {
  const path = join(root, 'dist', 'dev', metaModule.artifactFor(engine));
  if (!existsSync(path)) {
    console.error(`找不到产物：${path}`);
    console.error('请先运行 npm run build:all -- --dev。');
    process.exit(2);
  }
  return readFileSync(path, 'utf8').replace(
    /^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/,
    '',
  );
}

const BUNDLES = {
  bing: loadBundle('bing'),
  google: loadBundle('google'),
  baidu: loadBundle('baidu'),
};

const server = createServer((req, res) => {
  if (req.url === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }
  const engine = ['bing', 'google', 'baidu'].find((id) => req.url.startsWith(`/${id}`));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGES[engine ?? 'bing']);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();

/**
 * 每家的页面地址。都带追踪参数，供「净化链接」端到端验证使用；
 * 也让三个引擎各有一个**自己的**搜索结果页可接管。
 */
const urlFor = (engine) => `http://127.0.0.1:${port}/${engine}.html?q=test&cvid=ABC123&form=QBRE`;

const browser = await launchObscura();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

await page.route('**/*', (route) => {
  const url = new URL(route.request().url());
  if (url.hostname === '127.0.0.1' && url.port === String(port)) return route.continue();
  return route.abort();
});

let pass = true;
const check = (label, ok, detail = '') => {
  if (!ok) pass = false;
  console.log(`  ${ok ? '✅' : '❌'} ${label}${detail ? `  — ${detail}` : ''}`);
};

/** 三家的"脚本存储"，在 Node 侧持有、跨访问累积（= 真机上的持久存储） */
let vault = { bing: {}, google: {}, baidu: {} };

const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * 打开某引擎的搜索页，并注入三份产物。
 *
 * 只有 `owner` 那一家会拿到 `__SE_FORCE_ENGINE__` 而接管本页；
 * 其余两家模拟「同伴页面上只登记、不接管」的真实路径
 * （它们会发布自己的配置，然后退出）。
 *
 * @param {object} opts
 * @param {string} opts.owner   哪一家接管本页
 * @param {object} [opts.channel] 预先污染窗口登记表（测畸形数据）
 */
async function visit({ owner, channel = null }) {
  await page.goto(urlFor(owner), { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ srcs, snapshot, channelData, ownerId }) => {
      delete globalThis.__dotSearchConfig__;
      delete globalThis.__dotSearchPresence__;
      if (channelData) globalThis.__dotSearchConfig__ = channelData;

      const stores = snapshot;
      globalThis.__seStores = stores;

      /*
       * 用参数注入各自的 GM 存储函数：词法作用域只对该次调用生效，
       * 于是"存储按脚本隔离"，而 unsafeWindow 传同一个页面 window。
       *
       * 注入顺序刻意打乱（google → baidu → bing），确保同步不依赖
       * "谁先跑" —— 真机上注入顺序同样不保证。
       */
      for (const engine of ['google', 'baidu', 'bing']) {
        const bank = stores[engine];
        const get = (key, fallback) => (key in bank ? bank[key] : fallback);
        const set = (key, value) => {
          bank[key] = value;
        };
        // 只有 owner 拿到强制引擎钩子，其余按真实路径"只登记不接管"
        globalThis.__SE_FORCE_ENGINE__ = engine === ownerId ? ownerId : null;
        // eslint-disable-next-line no-new-func
        new Function(
          'GM_getValue',
          'GM_setValue',
          'GM_addStyle',
          'unsafeWindow',
          srcs[engine],
        )(get, set, () => {}, window);
      }
      return stores;
    },
    { srcs: BUNDLES, snapshot: clone(vault), channelData: channel, ownerId: owner },
  );
  await page.waitForTimeout(1700);
  const after = await page.evaluate(() => globalThis.__seStores);
  vault = after ?? vault;
  return vault;
}

const settingsOf = (v, engine) => {
  const raw = v[engine]?.['search-enhance:settings'];
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return {
      privacy: p.privacy === true,
      autoLoadMore: p.autoLoadMore === true,
      // 缺省视为出厂默认 true（与 settings-store 的 DEFAULTS 保持一致）
      quickSwitch: p.quickSwitch !== false,
    };
  } catch {
    return null;
  }
};

const rulesOf = (v, engine) => {
  const raw = v[engine]?.['search-enhance:filter-rules'];
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p.map((r) => `${r.domain}:${r.action}`).sort().join(',') : null;
  } catch {
    return null;
  }
};

const sameSettings = (v, a, b) =>
  JSON.stringify(settingsOf(v, a)) === JSON.stringify(settingsOf(v, b));
const sameRules = (v, a, b) => rulesOf(v, a) === rulesOf(v, b);

const seed = ({ privacy, autoLoadMore, quickSwitch, rules, rev, rulesRev }) => {
  const s = {};
  if (privacy !== undefined || autoLoadMore !== undefined || quickSwitch !== undefined) {
    s['search-enhance:settings'] = JSON.stringify({
      privacy: Boolean(privacy),
      autoLoadMore: Boolean(autoLoadMore),
      quickSwitch: quickSwitch !== false,
    });
  }
  if (rev !== undefined) s['search-enhance:settings-rev'] = rev;
  if (rules !== undefined) s['search-enhance:filter-rules'] = JSON.stringify(rules);
  if (rulesRev !== undefined) s['search-enhance:filter-rules-rev'] = rulesRev;
  return s;
};

const log3 = (v, label) => {
  console.log(
    `  ${label}：Bing=${JSON.stringify(settingsOf(v, 'bing'))}/${rulesOf(v, 'bing')}` +
      `  Google=${JSON.stringify(settingsOf(v, 'google'))}/${rulesOf(v, 'google')}` +
      `  百度=${JSON.stringify(settingsOf(v, 'baidu'))}/${rulesOf(v, 'baidu')}`,
  );
};

const WANT = { privacy: true, autoLoadMore: true, quickSwitch: true };
const WANT_RULES = 'csdn.net:hide';

/* ================================================================== */

console.log('\n=== 1. 在 Bing 配好 → 换到 Google / 百度 不用再配 ===');

vault = {
  bing: seed({ ...WANT, rules: [{ domain: 'csdn.net', action: 'hide' }], rev: 1700000000000, rulesRev: 1700000000001 }),
  google: {},
  baidu: {},
};

await visit({ owner: 'bing' });
await visit({ owner: 'google' });
const v1 = await visit({ owner: 'baidu' });
log3(v1, '依次访问三家之后');

check(
  'Google 采纳了 Bing 的开关',
  JSON.stringify(settingsOf(v1, 'google')) === JSON.stringify(WANT),
  JSON.stringify(settingsOf(v1, 'google')),
);
check('Google 采纳了 Bing 的过滤规则', rulesOf(v1, 'google') === WANT_RULES, rulesOf(v1, 'google'));
check(
  '百度采纳了 Bing 的开关',
  JSON.stringify(settingsOf(v1, 'baidu')) === JSON.stringify(WANT),
  JSON.stringify(settingsOf(v1, 'baidu')),
);
check('百度采纳了 Bing 的过滤规则', rulesOf(v1, 'baidu') === WANT_RULES, rulesOf(v1, 'baidu'));

console.log('\n=== 2. 三家收敛到同一份内容 ===');

check('三家设置一致', sameSettings(v1, 'bing', 'google') && sameSettings(v1, 'google', 'baidu'));
check('三家规则一致', sameRules(v1, 'bing', 'google') && sameRules(v1, 'google', 'baidu'));

console.log('\n=== 3. 时间戳更大的一方胜出（"最后改动"为准）===');

vault = {
  bing: seed({ privacy: true, autoLoadMore: false, rules: [{ domain: 'csdn.net', action: 'hide' }], rev: 1700000000000, rulesRev: 1700000000000 }),
  google: seed({ privacy: false, autoLoadMore: true, rules: [{ domain: 'zhihu.com', action: 'badge' }], rev: 1700000001000, rulesRev: 1700000001000 }),
  baidu: seed({ privacy: false, autoLoadMore: true, rules: [{ domain: 'zhihu.com', action: 'badge' }], rev: 1700000002000, rulesRev: 1700000002000 }),
};
await visit({ owner: 'bing' });
check(
  'Bing 采纳了时间戳最新的百度那份',
  JSON.stringify(settingsOf(vault, 'bing')) ===
    JSON.stringify({ privacy: false, autoLoadMore: true, quickSwitch: true }) &&
    rulesOf(vault, 'bing') === 'zhihu.com:badge',
  `${JSON.stringify(settingsOf(vault, 'bing'))}/${rulesOf(vault, 'bing')}`,
);
await visit({ owner: 'google' });
const v3 = await visit({ owner: 'baidu' });
log3(v3, '依次访问三家之后');
check('三家最终一致于最新那份', sameSettings(v3, 'bing', 'google') && sameSettings(v3, 'google', 'baidu'));

console.log('\n=== 4. 没改过的那家不会盖掉改过的那家（升级场景）===');

/*
 * 刚升级上来时三份配置**都没有时间戳**（都是 0）。
 * 若按引擎顺序硬挑，Bing 的出厂默认（全关、空列表）会盖掉
 * Google 真的开过的开关 —— 用户升级后发现设置没了。
 * 期望：采纳「改过的那一份」。
 */
vault = {
  bing: seed({ privacy: false, autoLoadMore: false, rules: [] }),
  google: seed({ privacy: true, autoLoadMore: true, rules: [{ domain: 'csdn.net', action: 'hide' }] }),
  baidu: seed({ privacy: false, autoLoadMore: false, rules: [] }),
};
await visit({ owner: 'bing' });
log3(vault, '访问 Bing 后');
check(
  '默认值没有盖掉改过的配置',
  JSON.stringify(settingsOf(vault, 'bing')) === JSON.stringify(WANT) && rulesOf(vault, 'bing') === WANT_RULES,
  `${JSON.stringify(settingsOf(vault, 'bing'))}/${rulesOf(vault, 'bing')}`,
);

/*
 * 同一场景，但「改过的」那家**只关了快捷切换**（其余都是默认值）。
 * quickSwitch 的默认是 true，用户的 false 是明确的改动；
 * 若 isCustomized 漏掉这一条，这份设置会被当成"没动过"而被默认值盖掉，
 * 表现就是升级后「切换」入口又冒出来了。
 */
console.log('  ---- 只关了「快捷切换」也算改过 ----');
vault = {
  bing: seed({ privacy: false, autoLoadMore: false, quickSwitch: true, rules: [] }),
  google: seed({ privacy: false, autoLoadMore: false, quickSwitch: false, rules: [] }),
  baidu: seed({ privacy: false, autoLoadMore: false, quickSwitch: true, rules: [] }),
};
await visit({ owner: 'bing' });
log3(vault, '访问 Bing 后');
check(
  '只关快捷切换的那份被采纳（quickSwitch=false）',
  settingsOf(vault, 'bing')?.quickSwitch === false,
  JSON.stringify(settingsOf(vault, 'bing')),
);

console.log('\n=== 5. 只装一个产物时配置原样保留 ===');

vault = {
  bing: seed({ privacy: true, autoLoadMore: false, rules: [{ domain: 'example.com', action: 'badge' }], rev: 1700000000000, rulesRev: 1700000000000 }),
  google: {},
  baidu: {},
};
// 只注入 Bing 一份产物：没有同伴可采纳，采纳步骤必须什么都不做
await page.goto(urlFor('bing'), { waitUntil: 'domcontentloaded' });
const solo = await page.evaluate(
  ({ src, bank }) => {
    globalThis.__SE_FORCE_ENGINE__ = 'bing';
    delete globalThis.__dotSearchConfig__;
    globalThis.GM_getValue = (k, d) => (k in bank ? bank[k] : d);
    globalThis.GM_setValue = (k, v) => {
      bank[k] = v;
    };
    globalThis.GM_addStyle = () => {};
    // eslint-disable-next-line no-new-func
    new Function('unsafeWindow', src)(window);
    return bank;
  },
  { src: BUNDLES.bing, bank: clone(vault.bing) },
);
await page.waitForTimeout(1500);
check(
  '单产物时配置原样保留',
  JSON.stringify(JSON.parse(solo['search-enhance:settings'] ?? 'null')) ===
    JSON.stringify({ privacy: true, autoLoadMore: false, quickSwitch: true }) &&
    (solo['search-enhance:filter-rules'] ?? '').includes('example.com'),
  solo['search-enhance:settings'],
);

console.log('\n=== 6. 登记表被页面改坏时不影响本机配置 ===');

vault = {
  bing: seed({ privacy: false, autoLoadMore: false, rules: [{ domain: 'keep.com', action: 'badge' }] }),
  google: {},
  baidu: {},
};
await visit({
  owner: 'bing',
  channel: {
    settings: {
      google: null,
      baidu: 42,
      bad: { raw: 123, updatedAt: 1 },
      worse: { raw: '', updatedAt: 9999999999999 },
      weird: { raw: '{"privacy":true}', updatedAt: 'not-a-number' },
    },
    rules: ['not-an-object'],
  },
});
check('畸形登记未破坏本机规则', rulesOf(vault, 'bing') === 'keep.com:badge', rulesOf(vault, 'bing'));
check(
  '页面未因畸形数据抛错（仍有根容器）',
  await page.evaluate(() => Boolean(document.getElementById('se-root'))),
);

console.log('\n=== 7. 同步来的「净化链接」真的作用于页面 ===');

/*
 * 只证明"存下来"不够，要证明别家按它做事。
 * 让 Bing 有 privacy=true，在 Bing 页重写完成后地址栏应被净化掉
 * cvid / form（净化规则本身由 verify-sanitize 单测覆盖，这里测端到端）。
 */
vault = {
  bing: seed({ privacy: true, autoLoadMore: false, rules: [], rev: 1700000000000, rulesRev: 1700000000000 }),
  google: {},
  baidu: {},
};
await visit({ owner: 'bing' });
const addr = await page.evaluate(() => location.href);
console.log(`  地址栏：${addr}`);
check('追踪参数被净化掉', !/cvid=|form=/.test(addr), addr);
check('搜索词仍在', /[?&]q=test\b/.test(addr), addr);

console.log('\n=== 8. 通道里同时登记了三家的两项配置 ===');

const channel = await page.evaluate(() => {
  const store = globalThis.__dotSearchConfig__;
  if (!store) return null;
  const out = {};
  for (const [topic, slot] of Object.entries(store)) {
    out[topic] = Object.keys(slot ?? {}).sort();
  }
  return out;
});
console.log(`  通道：${JSON.stringify(channel)}`);
check(
  'settings 登记了三家',
  JSON.stringify(channel?.settings) === JSON.stringify(['baidu', 'bing', 'google']),
  JSON.stringify(channel?.settings),
);
check(
  'rules 登记了三家',
  JSON.stringify(channel?.rules) === JSON.stringify(['baidu', 'bing', 'google']),
  JSON.stringify(channel?.rules),
);

console.log(pass ? '\n✅ 全部通过' : '\n❌ 存在失败项');

await browser.close();
await new Promise((r) => server.close(r));
process.exit(pass ? 0 : 1);
