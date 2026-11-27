/**
 * 产物联动：每个产物登记「本引擎可用」，并读取其余产物。
 *
 * ## 为什么必须让产物互相「看见」
 *
 * 「切换」菜单只有在装了**两个以上** dotSearch 脚本时才该出现，
 * 且只能列出真正装了的引擎。问题在于用户脚本之间**没有共享存储**：
 * `GM_getValue` / `GM_setValue` 的存储按脚本实例隔离，
 * 每个产物是一个独立脚本，即使 `@namespace` 相同也读不到彼此的值；
 * `localStorage` 又按源隔离，bing.com 读不到 google.com 写的键。
 *
 * 因此唯一可靠的办法是让产物**同时出现在同一个页面上**：
 * 每个产物除了自己的引擎，还会在其它引擎的搜索结果页上注入
 * （见 `meta.ts` 的 `PEER_INCLUDES`）。在那里它只做一件事 ——
 * 往页面 window 登记自己，然后立即退出，不重写、不注入样式。
 *
 * ## 为什么用页面 window 而不是 GM 存储
 *
 * 同一个页面上，多个脚本共享同一个页面 `window`（`unsafeWindow` 就是它）。
 * 登记只是「本页此刻有哪些产物在跑」，随页面一起销毁，
 * 不存在「卸载后残留」的问题：找不到即视为没装。
 *
 * 代价是页面自身也能改这个对象，所以读取时要校验主机名 ——
 * 见 `ALLOWED_HOSTS`：登记项只用来拼切换地址，不能成为任意跳转的入口。
 */
import { ENGINE_IDS } from '../engines/ids.js';
import type { EngineAdapter } from '../types/engine.js';
import { log } from './env.js';
import { pageWindow } from './page-window.js';

/** 一项「本引擎可用」的登记 */
export interface PeerEngine {
  id: string;
  /** 引擎显示名，直接作为切换菜单的条目文字 */
  name: string;
  /** 切换时使用的规范源（不含路径），如 https://www.google.com */
  origin: string;
  /** 搜索页路径，与适配器的 searchForm.path 一致 */
  path: string;
  /** 关键词参数名，与适配器的 searchForm.param 一致 */
  param: string;
}

/** 页面 window 上承载登记表的属性名 */
const STORE_KEY = '__dotSearchPresence__';

/** 登记变化事件：晚到的产物可以让已挂载的切换菜单补上条目 */
export const PRESENCE_EVENT = 'dotsearch:presence';

/**
 * 登记项的来源校验。
 *
 * 切换地址由登记项拼出来，若页面脚本篡改了 `origin`，
 * 点击「切换到 Google」就可能被带到任意站点。
 * 因此每个引擎只接受属于它自己的主机（与 engines/*.ts 的判据同义）。
 */
const ALLOWED_HOSTS: Record<string, RegExp> = {
  bing: /(^|\.)bing\.com$/i,
  google: /^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/i,
  baidu: /(^|\.)baidu\.com$/i,
};

type Store = Record<string, unknown>;

function readStore(host: Window): Store {
  const raw = (host as unknown as Record<string, unknown>)[STORE_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Store;
}

/** 校验并归一化一条登记；不合规的当作不存在 */
function normalize(id: string, raw: unknown): PeerEngine | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;

  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const origin = typeof value.origin === 'string' ? value.origin : '';
  const path = typeof value.path === 'string' ? value.path : '';
  const param = typeof value.param === 'string' ? value.param : '';
  if (!name || !origin || !path.startsWith('/') || !param) return null;
  // 路径里带 ? / # 会把拼出来的切换地址截断，参数名带符号同理 —— 一律不认
  if (path.includes('?') || path.includes('#')) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(param)) return null;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  // origin 应当只有协议与主机；带路径说明登记被改坏了
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;

  const allowed = ALLOWED_HOSTS[id];
  if (!allowed || !allowed.test(parsed.hostname)) return null;

  return { id, name, origin: parsed.origin, path, param };
}

/**
 * 登记本产物。
 *
 * 在 `index.ts` 里**无论当前页面是否归本引擎管**都要调用：
 * 正是靠这一点，Bing 页面上的 Google 产物才能被 Bing 产物看见。
 */
export function publishPresence(engine: EngineAdapter): void {
  const host = pageWindow();
  const hostname = engine.hostnames[0];
  if (!host || !hostname) return;

  const store = readStore(host);
  store[engine.id] = {
    name: engine.name,
    origin: `https://${hostname}`,
    path: engine.searchForm.path,
    param: engine.searchForm.param,
  };

  try {
    (host as unknown as Record<string, unknown>)[STORE_KEY] = store;
  } catch (err) {
    // 页面把 window 封死等极端情况：联动失效，但不该影响本页的其余功能
    log.info('联动登记失败：', err);
  }

  /*
   * 通知已挂载的切换菜单补建条目。
   * 事件派发失败不影响登记本身（读取方靠开页时那次读取兜底），
   * 因此静默处理 —— 这里没有值得打扰用户的诊断。
   */
  try {
    host.dispatchEvent(new CustomEvent(PRESENCE_EVENT, { detail: engine.id }));
  } catch {
    /* ignore */
  }
}

/**
 * 读取除当前引擎之外的登记项。
 *
 * 顺序按 `ENGINE_IDS` 的登记顺序，
 * 与菜单里的排列一致，不随注入先后跳动。
 */
export function getPeerEngines(currentId: string): PeerEngine[] {
  const host = pageWindow();
  if (!host) return [];

  const store = readStore(host);
  const peers: PeerEngine[] = [];
  for (const id of ENGINE_IDS) {
    if (id === currentId) continue;
    const peer = normalize(id, store[id]);
    if (peer) peers.push(peer);
  }
  return peers;
}

/** 用某个引擎搜索这个词的地址 */
export function switchUrl(peer: PeerEngine, query: string): string {
  return `${peer.origin}${peer.path}?${peer.param}=${encodeURIComponent(query)}`;
}

/** 监听登记变化，返回取消函数 */
export function onPresenceChange(listener: () => void): () => void {
  const host = pageWindow();
  if (!host) return () => {};

  const handler = (): void => listener();
  host.addEventListener(PRESENCE_EVENT, handler);
  return () => host.removeEventListener(PRESENCE_EVENT, handler);
}
