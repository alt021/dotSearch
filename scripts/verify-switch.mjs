/**
 * 联动「切换」验证：其它产物的检测、菜单内容与当前引擎排除。
 *
 * 为什么单独一个脚本：产物之间没有共享存储，检测靠的是
 * 「同伴产物也在同一页面上跑过」（见 src/core/presence.ts）。
 * 真实浏览器里只注入一个产物，页面上自然没有同伴，
 * 所以在注入前先往页面 window 写一份登记表，模拟同伴已装。
 *
 * 用例：
 *   1. 装了 Google + 百度 → 出现「切换」，只列这两家，不含当前引擎
 *   2. 只装 Google        → 只列 Google
 *   3. 谁都没装           → 不出现「切换」，菜单保持原样
 *   4. 登记项主机被篡改   → 该项被忽略，不生成跳转入口
 *
 *   node scripts/verify-switch.mjs [样例HTML路径]
 */
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { launchObscura } from './lib/browser.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const samplePath =
  process.argv.slice(2).find((a) => !a.startsWith('--')) ??
  join(root, '.build', 'bing-live.html');

if (!existsSync(samplePath)) {
  console.error(`找不到样例 HTML：${samplePath}`);
  console.error('请先抓取 Bing 结果页（npm run sample），或用第一个参数指定路径。');
  process.exit(2);
}

const html = readFileSync(samplePath, 'utf8');

const metaModule = await import(
  `file://${join(root, '.build', 'meta.mjs').replace(/\\/g, '/')}`
);
const bundlePath = join(root, 'dist', 'dev', metaModule.artifactFor('bing'));
if (!existsSync(bundlePath)) {
  console.error(`找不到产物：${bundlePath}`);
  console.error('请先运行 npm run build:dev（或 npm run verify:switch）。');
  process.exit(2);
}
// 去掉 UserScript 头部注释，只执行主体（模拟 Tampermonkey 注入）
const code = readFileSync(bundlePath, 'utf8').replace(
  /^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/,
  '',
);

const server = createServer((req, res) => {
  if (req.url === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
// 关键词带空格，便于确认切换地址做过编码
const pageUrl = `http://127.0.0.1:${port}/bing.html?q=hello%20world`;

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

const PRESENCE = {
  google: {
    name: 'Google',
    origin: 'https://www.google.com',
    path: '/search',
    param: 'q',
  },
  baidu: {
    name: '百度',
    origin: 'https://www.baidu.com',
    path: '/s',
    param: 'wd',
  },
};

/**
 * 载入样例页、写入登记表、注入产物，返回页头状态。
 * 每次都重新 goto：我们要的是「新文档 + 不同的同伴组合」。
 */
async function mount(presence) {
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ src, store }) => {
      globalThis.__SE_FORCE_ENGINE__ = 'bing';
      if (store) globalThis.__dotSearchPresence__ = store;
      // eslint-disable-next-line no-new-func
      new Function(src)();
    },
    { src: code, store: presence },
  );
  await page.waitForTimeout(1500);

  return page.evaluate(() => {
    const switchBtn = document.querySelector('.se-switch-btn');
    const menuBtn = document.querySelector('.se-menu-btn:not(.se-switch-btn)');
    const popup = document.getElementById('se-switch-popup');
    const anchors = popup ? [...popup.querySelectorAll('a.se-menu-link')] : [];

    return {
      switchExists: Boolean(switchBtn),
      switchLabel: (switchBtn?.textContent ?? '').trim(),
      controls: switchBtn?.getAttribute('aria-controls') ?? null,
      menuExists: Boolean(menuBtn),
      // 「切换」必须在「菜单」左侧：DOM 顺序与横坐标都要在前
      beforeMenu:
        Boolean(switchBtn && menuBtn) &&
        Boolean(
          switchBtn.compareDocumentPosition(menuBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
        ) &&
        switchBtn.getBoundingClientRect().left < menuBtn.getBoundingClientRect().left,
      popupClosed: popup ? popup.hasAttribute('inert') : null,
      items: anchors.map((a) => ({
        label: (a.textContent ?? '').trim(),
        href: a.getAttribute('href'),
        target: a.getAttribute('target'),
      })),
    };
  });
}

const openSwitch = async () => {
  await page.evaluate(() => {
    document
      .querySelector('.se-switch-btn')
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  await page.waitForTimeout(120);
  return page.evaluate(() => {
    const popup = document.getElementById('se-switch-popup');
    return {
      open: popup ? !popup.hasAttribute('inert') : false,
      display: popup ? getComputedStyle(popup).display : null,
    };
  });
};

/* ------------------------------------------------------------------ */

console.log('\n=== 装了另外两个引擎 ===');
const both = await mount(PRESENCE);
check('出现「切换」按钮', both.switchExists);
check('按钮文字为「切换」', both.switchLabel === '切换', both.switchLabel);
check('面板 id 正确', both.controls === 'se-switch-popup');
check('「切换」在「菜单」左侧', both.beforeMenu);
check('初始收起', both.popupClosed === true);
check('菜单仍存在', both.menuExists);
check(
  '条目为 Google 与百度',
  both.items.map((i) => i.label).join('|') === 'Google|百度',
  JSON.stringify(both.items.map((i) => i.label)),
);
check(
  '不含当前引擎',
  !both.items.some((i) => /bing/i.test(i.label) || /bing\.com/i.test(i.href ?? '')),
);
check(
  '切换地址带当前关键词',
  both.items[0]?.href === 'https://www.google.com/search?q=hello%20world',
  both.items[0]?.href ?? '-',
);
check(
  '百度用自己参数名',
  both.items[1]?.href === 'https://www.baidu.com/s?wd=hello%20world',
  both.items[1]?.href ?? '-',
);
check(
  '同标签页打开',
  both.items.every((i) => i.target === null),
);

const opened = await openSwitch();
check('点击后展开', opened.open && opened.display !== 'none', JSON.stringify(opened));

console.log('\n=== 只装 Google ===');
const one = await mount({ google: PRESENCE.google });
check('出现「切换」', one.switchExists);
check('只列 Google', one.items.map((i) => i.label).join('|') === 'Google');

console.log('\n=== 没有同伴产物 ===');
const none = await mount(null);
check('不出现「切换」', !none.switchExists);
check('菜单照常存在', none.menuExists);

console.log('\n=== 登记项主机被篡改 ===');
const forged = await mount({
  google: { ...PRESENCE.google, origin: 'https://evil.example' },
});
check('伪造项被忽略', !forged.switchExists);

/*
 * 同伴页面上的行为：本产物被「别人的搜索页」匹配到，
 * 它只能登记自己然后退出 —— 一旦在这里重写页面或注入样式，
 * 就会出现两个脚本抢同一页的场面。
 */
console.log('\n=== 同伴页面：只登记、不接管 ===');
await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
await page.evaluate((src) => {
  // eslint-disable-next-line no-new-func
  new Function(src)();
}, code);
await page.waitForTimeout(800);
const peerOnly = await page.evaluate(() => ({
  rewritten: Boolean(document.getElementById('se-root')),
  // 未匹配任何引擎（本地地址），Runner 不应启动
  injectedStyle: Boolean(document.getElementById('search-enhance-styles')),
  registered: Boolean(globalThis.__dotSearchPresence__?.bing),
  switchBtn: Boolean(document.querySelector('.se-switch-btn')),
}));
check('没有重写页面', !peerOnly.rewritten);
check('没有注入样式', !peerOnly.injectedStyle);
check('登记了本引擎', peerOnly.registered);
check('页面上没有切换按钮（无人接管本页）', !peerOnly.switchBtn);

console.log(pass ? '\n✅ 全部通过' : '\n❌ 存在失败项');

await browser.close();
await new Promise((r) => server.close(r));
process.exit(pass ? 0 : 1);
