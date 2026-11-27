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
 *
 * @param presence 预先写入的联动登记表（模拟同伴已装）
 * @param settings 预先写入的附加设置（模拟用户改过的开关），
 *                 形如 { quickSwitch: false }
 */
async function mount(presence, settings = null) {
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ src, store, settings: settingsData }) => {
      globalThis.__SE_FORCE_ENGINE__ = 'bing';
      if (store) globalThis.__dotSearchPresence__ = store;
      if (settingsData) {
        localStorage.setItem('search-enhance:settings', JSON.stringify(settingsData));
      } else {
        localStorage.removeItem('search-enhance:settings');
      }
      // eslint-disable-next-line no-new-func
      new Function(src)();
    },
    { src: code, store: presence, settings },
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
 * 「快捷切换」开关：关闭后「切换」入口必须消失，
 * 而**其余一切不变** —— 菜单还在、同伴登记仍在、页面照常重写。
 * 这正是需求里「只隐藏入口，无其他任何行为变更」的断言。
 */
console.log('\n=== 快捷切换关闭：只隐藏入口 ===');
const quickOff = await mount(PRESENCE, { quickSwitch: false });
check('不出现「切换」', !quickOff.switchExists);
check('菜单照常存在', quickOff.menuExists);
const quickOffState = await page.evaluate(() => ({
  // 联动登记本身不受影响（关的只是界面入口）
  registered: Object.keys(globalThis.__dotSearchPresence__ ?? {}).length,
  // 页面照常重写
  rewritten: Boolean(document.getElementById('se-root')),
  // 切换面板不应残留
  popupGone: !document.getElementById('se-switch-popup'),
}));
check('联动登记不受影响', quickOffState.registered > 0, `登记 ${quickOffState.registered} 项`);
check('页面照常重写', quickOffState.rewritten);
check('切换面板未残留', quickOffState.popupGone);

console.log('\n=== 快捷切换开启：入口照常出现 ===');
const quickOn = await mount(PRESENCE, { quickSwitch: true });
check('出现「切换」', quickOn.switchExists);
check('条目仍为 Google 与百度', quickOn.items.map((i) => i.label).join('|') === 'Google|百度');

console.log('\n=== 未设置过该项时默认为开启 ===');
/*
 * 升级上来的老用户设置里没有 quickSwitch 字段；
 * 入口必须照常显示，不能被"未知字段当 false"误关掉。
 */
const legacy = await mount(PRESENCE, { privacy: true });
check('老设置（无 quickSwitch）仍显示「切换」', legacy.switchExists);

/*
 * 会话中途开关：关闭后立即移除，重新打开立即补回。
 * 面板就是在同一页上操作的，用户不会去刷新。
 */
console.log('\n=== 会话中途切换：即时生效 ===');
await mount(PRESENCE, { quickSwitch: true });
const toggleMidSession = await page.evaluate(async () => {
  const before = Boolean(document.querySelector('.se-switch-btn'));

  // 直接驱动真实入口：菜单 → 附加设置 → 快捷切换开关
  document.querySelector('.se-menu-btn')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  document.querySelector('#se-menu-popup .se-menu-settings')?.click();
  const toggle = document.querySelector('.se-quick-switch-toggle');
  const label = toggle
    ?.closest('.se-settings-row')
    ?.querySelector('.se-settings-label')?.textContent?.trim();
  const hint = toggle
    ?.closest('.se-settings-row')
    ?.querySelector('.se-settings-hint')?.textContent?.trim();
  const checkedBefore = toggle?.getAttribute('aria-checked');

  toggle?.click();
  await new Promise((r) => setTimeout(r, 150));
  const afterOff = Boolean(document.querySelector('.se-switch-btn'));
  const storedOff = JSON.parse(localStorage.getItem('search-enhance:settings') ?? '{}')
    .quickSwitch;

  // 再点一次打开
  toggle?.click();
  await new Promise((r) => setTimeout(r, 150));
  const afterOn = Boolean(document.querySelector('.se-switch-btn'));

  return { before, label, hint, checkedBefore, afterOff, storedOff, afterOn };
});

check('开关标签为「快捷切换」', toggleMidSession.label === '快捷切换', toggleMidSession.label ?? '-');
check(
  '说明为「快捷切换要使用的搜索引擎。」',
  toggleMidSession.hint === '快捷切换要使用的搜索引擎。',
  toggleMidSession.hint ?? '-',
);
check('默认已开启', toggleMidSession.checkedBefore === 'true', toggleMidSession.checkedBefore ?? '-');
check('会话中途关闭后入口立即消失', toggleMidSession.before && !toggleMidSession.afterOff);
check('关闭状态已持久化', toggleMidSession.storedOff === false, String(toggleMidSession.storedOff));
check('重新开启后入口立即恢复', toggleMidSession.afterOn);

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
