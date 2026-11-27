/**
 * 测试用浏览器接入层：统一指向本机 Obscura。
 *
 * ## 接入方式
 *
 * Obscura 通过 `obscura serve` 暴露 Chrome DevTools Protocol（CDP）。
 * 本模块负责三件事，验证脚本只调 `launchObscura()` / `launchObscuraPersistent()`：
 *
 *   1. 用 `--ready-file` 启动服务，**等它真正就绪**再连接
 *      （就绪文件里带实际监听的 host / port / pid，比盲猜端口可靠）；
 *   2. 在页面侧把 CDP 包装成 `playwright-core` 的 `Browser` / `Page`，
 *      验证脚本照常 `page.evaluate()` / `page.goto()`；
 *   3. 关闭时先等 CDP 回执（有上限），再确保服务进程退出，
 *      避免「页面关完了、进程还在」把整轮验证卡死。
 *
 * ## 依赖
 *
 * `playwright-core` 是仓库自己的 devDependency（`npm install` 即装好），
 * 不再从某个外部工作区的绝对路径加载 —— 换机器 / 清理目录都不会失联。
 * Obscura 本身是独立可执行文件，路径见 `OBSCURA`。
 *
 * ## 常用参数
 *
 *   --allow-private-network  允许访问 127.0.0.1 上的本地验证页
 *   --proxy                  走本机代理（默认 127.0.0.1:7890，可用 SE_PROXY 覆盖）
 *   --storage-dir            持久化 Cookie / 缓存（实时验证用）
 *   --stealth                反指纹模式（部分站点需要）
 *
 * 运行这些脚本需要在沙箱外（浏览器进程无法在沙箱内启动）。
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

/** 本模块位于 <root>/scripts/lib/，上溯三层即项目根 */
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** 本机 Obscura 可执行文件（唯一出处，换路径只改这里） */
export const OBSCURA = 'C:/Users/AmeXE2/Documents/Programs/Tools/Obscura/obscura.exe';

/** 实时测试共用的持久化配置目录（Obscura --storage-dir） */
export const PROFILE_DIR = join(root, '.build', 'obscura-profile');

/** 本机代理地址；系统代理实测为 7890，可用环境变量覆盖 */
export const DEFAULT_PROXY = process.env.SE_PROXY || 'http://127.0.0.1:7890';

/**
 * Obscura 0.2.x 的能力边界（实测）。
 *
 * 它是轻量无头浏览器，DOM 与网络行为可用，但 CSS 状态与表单控件的
 * 部分实现不完整：
 *   - 不产生新标签页：window.open() 返回 null，target=_blank 不新建 Page
 *   - :focus / :hover 的 CSS 匹配不可靠（activeElement 正确，但样式不生效）
 *   - getComputedStyle().userSelect 返回空串
 *   - border 简写里的 var() 不作用到 input/select 等表单控件
 * 验证脚本据此跳过对应断言，避免把浏览器限制误报成产品故障。
 */
export const OBSCURA_SUPPORTS = Object.freeze({
  newTabs: false,
  focusState: false,
  hoverState: false,
  userSelect: false,
  formControlBorders: false,
});

export const NEW_TABS_SUPPORTED = OBSCURA_SUPPORTS.newTabs;

/** 等待 CDP 关闭回执的上限；超时直接杀服务进程 */
const CLOSE_TIMEOUT_MS = 10_000;

/** 启动服务到 CDP 可连接的上限 */
const START_TIMEOUT_MS = 20_000;

/** 已启动的 Obscura 服务进程；进程退出时兜底清理 */
const children = new Set();
let exitHookInstalled = false;

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once('exit', () => {
    for (const child of children) {
      try {
        child.kill();
      } catch {
        /* 进程已退出 */
      }
    }
  });
}

/** 确认 Obscura 存在，提前给出可操作的提示 */
export function assertObscura() {
  if (existsSync(OBSCURA)) return;
  console.error(`找不到 Obscura：${OBSCURA}`);
  console.error('测试统一在本机 Obscura 中进行。');
  console.error('若浏览器已迁移或升级，请更新 scripts/lib/browser.mjs 中的 OBSCURA。');
  process.exit(2);
}

/** 取一个空闲的本机端口 */
async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * 给一个 Promise 加超时上限。
 *
 * 只用于**收尾**（浏览器关闭）：正常路径在毫秒级完成，
 * 卡住时也必须让脚本继续走到 process.exit，而不是无限等待。
 */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
    // 正常关闭后不该因为这个定时器多活 10 秒
    timer.unref?.();
  });
  return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
}

function proxyToString(proxy) {
  if (!proxy) return null;
  if (typeof proxy === 'string') return proxy;
  if (!proxy.server) return null;
  let value = String(proxy.server);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
  return value;
}

function buildArgs(port, readyFile, options) {
  const args = ['serve', '-p', String(port), '--ready-file', readyFile];

  if (options.allowPrivateNetwork !== false) args.push('--allow-private-network');
  if (options.quiet !== false) args.push('--quiet');
  if (options.stealth) args.push('--stealth');
  if (options.userAgent) args.push('--user-agent', String(options.userAgent));
  if (options.storageDir) args.push('--storage-dir', String(options.storageDir));
  if (options.workers) args.push('--workers', String(options.workers));

  const proxy = proxyToString(options.proxy);
  if (proxy) args.push('--proxy', proxy);

  return args;
}

/**
 * 读取并解析 Obscura 的 `--ready-file`。
 * 成功时返回 `{ host, port, pid }`；文件尚未写出 / 内容不完整时返回 null。
 */
function readReadyFile(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed.port !== 'number') return null;
    return {
      host: typeof parsed.host === 'string' ? parsed.host : '127.0.0.1',
      port: parsed.port,
      pid: typeof parsed.pid === 'number' ? parsed.pid : null,
    };
  } catch {
    return null;
  }
}

/**
 * 等 Obscura 写出就绪文件。
 *
 * 这比「轮询 /json/version」更可靠：文件是在 V8 与监听套接字都就绪后
 * 原子写入的，读到内容即可连接；同时能拿到真实端口与 pid。
 */
async function waitForReady(readyFile, proc, timeout) {
  const deadline = Date.now() + timeout;
  let exitCode = null;
  proc.once('exit', (code) => {
    exitCode = code;
  });

  while (Date.now() < deadline) {
    if (exitCode !== null) {
      throw new Error(`Obscura 启动失败（退出码 ${exitCode}）`);
    }
    const ready = readReadyFile(readyFile);
    if (ready) return ready;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`等待 Obscura 就绪超时（${timeout}ms）：${readyFile}`);
}

/**
 * 启动 Obscura 并连上 CDP。
 * @param {object} [options]
 * @param {object|string} [options.proxy]  代理，如 { server: 'http://127.0.0.1:7890' }
 * @param {string} [options.userAgent]
 * @param {string} [options.storageDir]
 * @param {boolean} [options.stealth]
 * @param {boolean} [options.allowPrivateNetwork] 默认 true
 * @param {number} [options.timeout] 等待就绪的毫秒数
 */
async function startObscura(options = {}) {
  assertObscura();
  installExitHook();

  const port = await freePort();
  const readyDir = join(root, '.build');
  mkdirSync(readyDir, { recursive: true });
  const readyFile = join(
    readyDir,
    `obscura-ready-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.json`,
  );

  const logs = [];
  const proc = spawn(OBSCURA, buildArgs(port, readyFile, options), {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  children.add(proc);

  const capture = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue;
      logs.push(line);
      if (logs.length > 40) logs.shift();
    }
  };
  proc.stdout?.setEncoding('utf8');
  proc.stderr?.setEncoding('utf8');
  proc.stdout?.on('data', capture);
  proc.stderr?.on('data', capture);
  proc.once('exit', () => children.delete(proc));

  /** 服务进程与就绪文件里的 pid 都要收掉（worker 模式可能不是同一个） */
  const pids = new Set(proc.pid ? [proc.pid] : []);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const pid of pids) {
      try {
        process.kill(pid);
      } catch {
        /* 已退出 */
      }
    }
    rmSync(readyFile, { force: true });
  };

  try {
    const ready = await waitForReady(readyFile, proc, options.timeout ?? START_TIMEOUT_MS);
    if (ready.pid) pids.add(ready.pid);

    const endpoint = `http://${ready.host}:${ready.port}`;
    const browser = await chromium.connectOverCDP(endpoint);

    /*
     * `browser.close()` 会向 Obscura 发 Browser.close 并**等它回执**。
     * 实测偶尔收不到回执（页面已全部关闭、服务仍在，但命令永不 resolve），
     * 验证脚本就卡在最后一行不退出。关闭只是收尾，必须有上限。
     */
    const originalClose = browser.close.bind(browser);
    browser.close = async () => {
      try {
        await withTimeout(originalClose().catch(() => {}), CLOSE_TIMEOUT_MS);
      } finally {
        stop();
      }
    };
    browser.on('disconnected', stop);

    return { browser, port: ready.port, stop, originalClose };
  } catch (err) {
    stop();
    const detail = logs.slice(-12).join('\n');
    throw new Error(`${err?.message ?? err}${detail ? `\n${detail}` : ''}`);
  }
}

/**
 * 启动 Obscura 并返回 Browser（新开页面用 browser.newPage）。
 * @param {object} [options] 见 startObscura
 */
export async function launchObscura(options = {}) {
  const { browser } = await startObscura(options);
  return browser;
}

/**
 * 以**持久化配置目录**启动 Obscura，返回 BrowserContext。
 *
 * Obscura 的 `--storage-dir` 相当于持久化 profile：实时测试需要保留 Cookie，
 * 否则 Bing 会把每轮都当首次访问、做一次 `rdr=1` 重定向，
 * 把已经重写好的 DOM 冲掉。
 *
 * 注意：持久 profile 意味着测试之间会残留状态（Cookie、缓存）。
 * 这是**有意为之** —— 测的就是真实用户的浏览器状态。
 * 需要干净的初次访问时，删除该目录即可。
 *
 * @param {string} userDataDir 配置目录（建议用 PROFILE_DIR）
 * @param {object} [options] 见 startObscura，另支持 locale / viewport / colorScheme
 */
export async function launchObscuraPersistent(userDataDir, options = {}) {
  mkdirSync(userDataDir, { recursive: true });

  const { browser, stop, originalClose } = await startObscura({
    ...options,
    storageDir: options.storageDir ?? userDataDir,
  });

  const context = browser.contexts()[0] ?? (await browser.newContext());
  await applyContextOptions(context, options);

  const originalContextClose = context.close.bind(context);
  context.close = async () => {
    try {
      await withTimeout(
        originalContextClose().catch((err) => {
          // 默认 context 关闭会连带关掉浏览器，之后再次 close 可能报“已关闭”
          if (!/closed|disconnected|target/i.test(String(err?.message ?? err))) throw err;
        }),
        CLOSE_TIMEOUT_MS,
      );
    } finally {
      try {
        await withTimeout(originalClose().catch(() => {}), CLOSE_TIMEOUT_MS);
      } catch {
        /* ignore */
      }
      stop();
    }
  };

  return context;
}

/** 把 playwright 的 locale / viewport / colorScheme 应用到已有与后续页面 */
async function applyContextOptions(context, options) {
  const { locale, viewport, colorScheme } = options;

  if (locale) {
    const language = String(locale);
    const base = language.split('-')[0];
    await context
      .setExtraHTTPHeaders({ 'Accept-Language': `${language},${base};q=0.9` })
      .catch(() => {});
    await context
      .addInitScript({
        content: `Object.defineProperty(navigator, 'language', { get: () => ${JSON.stringify(
          language,
        )} }); Object.defineProperty(navigator, 'languages', { get: () => [${JSON.stringify(
          language,
        )}] });`,
      })
      .catch(() => {});
  }

  const apply = async (page) => {
    if (viewport) await page.setViewportSize(viewport).catch(() => {});
    if (colorScheme) await page.emulateMedia({ colorScheme }).catch(() => {});
  };

  for (const page of context.pages()) await apply(page);
  context.on('page', (page) => {
    void apply(page);
  });
}