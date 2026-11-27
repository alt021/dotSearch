/**
 * 附加设置的跨脚本同步通道（页面侧）。
 *
 * ## 要解决的问题
 *
 * 「附加设置」里有三样配置：`privacy`（净化链接）、`autoLoadMore`
 * （自动加载更多结果）、以及结果过滤规则。它们都存在**脚本级存储**里
 * （`GM_getValue` / `GM_setValue`），而这份存储是**按脚本实例隔离**的：
 * Bing / Google / 百度三个产物是三个独立脚本，即使 `@namespace` 相同，
 * 也读不到彼此写下的值。
 *
 * 于是用户在 Bing 版里开了「净化链接」，换到 Google 版又要再开一次 ——
 * 这在用户看来就是「设置丢了」。
 *
 * ## 为什么复用「同页共现」这条通道
 *
 * 三个产物本来就会在**所有**搜索结果页上同时注入（`meta.ts` 的
 * `PEER_INCLUDES`，原本是为「切换」按钮服务的，见 `core/presence.ts`）。
 * 同一个页面上，多个脚本共享同一个页面 `window`，因此这里可以：
 *
 *   1. 每个脚本启动时把**自己的**配置连同「最后写入时刻」发布到 window；
 *   2. 真正接管页面的那个脚本，在功能读取配置之前，
 *      从窗口里挑出**最新的那份**采纳到自己的脚本存储里。
 *
 * 不需要新增任何 `@grant`，也保留了「跨源持久化」这一条
 * （必应按 IP 分流，`cn.bing.com` 与 `www.bing.com` 是两个源）。
 *
 * ## 裁决规则
 *
 * 全序，两条：先比 `updatedAt`（大者新），相等时按 `ENGINE_IDS` 的顺序
 * 定胜负（靠前者优先）。第 2 条只用于「时间戳完全相同」的情形，
 * 保证同一页面上所有脚本算出来的赢家**必然一致**。
 *
 * 另有一步**不在这里做**：三份配置的时间戳可能都为 0
 * （刚升级上来，谁都没改过）。那是「偏好谁」的问题而非「谁更新」，
 * 由 `features/config-sync.ts` 结合 topic 语义决定 ——
 * 本模块只负责搬运与形状校验。
 *
 * ## 边界
 *
 * - 同步发生在**页面加载时**。改动要等下一次进入某个引擎的搜索页
 *   才会传过去 —— 与 `filter-store` 里「跨标签实时同步没做」一致，
 *   不额外承诺即时性。
 * - 登记表挂在页面 window 上，页面脚本理论上能改。因此这里只接受
 *   **形状正确**的条目；最坏后果是「本次会话的配置被改成别的值」，
 *   不是任意代码执行或跳转。
 * - 只同步**数据**，不同步「谁该生效」：本页归哪个引擎管仍由
 *   `index.ts` 的 ownsPage 判定，这里完全不参与。
 */
import { log } from './env.js';
import { pageWindow } from './page-window.js';
import { ENGINE_IDS } from '../engines/ids.js';

/** 可同步的配置种类。与各自 store 的持久化键一一对应 */
export const SYNC_TOPICS = ['settings', 'rules'] as const;

export type SyncTopic = (typeof SYNC_TOPICS)[number];

/** 一份配置快照 */
export interface ConfigEntry {
  /**
   * 原始 JSON 文本，与各自 store 的持久化格式**完全一致**。
   *
   * 刻意不在这里解析成对象：那样同步层就得认识每种配置的结构，
   * 以后加一个开关要改两处。保持「原样搬运」，
   * 解析与规范化仍由各自的 store 负责（它们本来就有这些逻辑）。
   */
  raw: string;
  /** 这份配置最后一次被用户写入的时刻（Date.now()），越大越新 */
  updatedAt: number;
}

/** 裁决结果：赢家是哪个引擎、内容是什么 */
export interface Winner extends ConfigEntry {
  /** 发布这份配置的引擎 id */
  engineId: string;
}

/** 页面 window 上承载配置登记表的属性名 */
const STORE_KEY = '__dotSearchConfig__';

type Store = Record<string, unknown>;

function readStore(host: Window): Store {
  const raw = (host as unknown as Record<string, unknown>)[STORE_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Store;
}

/**
 * 校验并归一化一条登记。
 *
 * 时间戳缺失或非法时按 0 处理 —— 0 表示「比任何一次真实写入都旧」，
 * 于是老版本留下的、没有时间戳的配置不会去覆盖新版本写下的。
 */
function normalizeEntry(raw: unknown): ConfigEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.raw !== 'string' || value.raw === '') return null;
  const updatedAt =
    typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
      ? value.updatedAt
      : 0;
  return { raw: value.raw, updatedAt };
}

/** 引擎在清单里的次序，用作时间戳相同时的确定性裁决 */
function engineOrder(id: string): number {
  const index = ENGINE_IDS.indexOf(id as (typeof ENGINE_IDS)[number]);
  // 不认识的 id（页面脚本伪造的）排到最后，永远赢不过真实产物
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * `a` 是否胜过 `b`（全序：时间戳优先，其次引擎次序）。
 *
 * 导出给编排层用：它需要在同一套全序下先做一次
 * 「未改动 vs 改动过」的筛选，再挑出最终赢家。
 */
export function beats(a: Winner, b: Winner): boolean {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return engineOrder(a.engineId) < engineOrder(b.engineId);
}

/**
 * 发布本产物的某一项配置。
 *
 * 在 `index.ts` 里**无论当前页面是否归本引擎管**都要调用：
 * 正是靠这一点，Bing 页面上的 Google 产物才能把自己的设置带过去。
 *
 * 每项配置各自占一个槽位（`store[topic][engineId]`），互不覆盖；
 * 写之前先复制一份，避免直接改动页面上的那个对象
 * （它是共享状态，别家可能同时持有引用）。
 */
export function publishConfig(
  engineId: string,
  topic: SyncTopic,
  entry: ConfigEntry,
): void {
  const host = pageWindow();
  if (!host) return;

  try {
    const store = readStore(host);
    const slot = store[topic];
    const next: Store =
      slot && typeof slot === 'object' && !Array.isArray(slot)
        ? { ...(slot as Store) }
        : {};
    next[engineId] = { raw: entry.raw, updatedAt: entry.updatedAt };
    store[topic] = next;
    (host as unknown as Record<string, unknown>)[STORE_KEY] = store;
  } catch (err) {
    // 页面把 window 封死等极端情况：同步失效，但不该影响本页的其余功能
    log.info(`配置同步发布失败（${topic}）：`, err);
  }
}

/**
 * 读取本页所有已发布的某项配置（包含自己发布的那份）。
 *
 * 只做「取出来并校验形状」，**不裁决谁赢** ——
 * 裁决需要一点 topic 专属的判断（见 `features/config-sync.ts`）：
 * 三份配置时间戳都为 0 时（刚升级上来、都还没改过），
 * 该优先采纳「用户真的动过」的那份，而不是按引擎顺序硬挑一个。
 * 那种判断不该塞进这个只管搬运的模块里。
 */
export function readAllConfig(topic: SyncTopic): Winner[] {
  const host = pageWindow();
  if (!host) return [];

  const store = readStore(host);
  const slot = store[topic];
  if (!slot || typeof slot !== 'object' || Array.isArray(slot)) return [];

  const entries: Winner[] = [];
  for (const [engineId, raw] of Object.entries(slot as Store)) {
    const entry = normalizeEntry(raw);
    if (entry) entries.push({ ...entry, engineId });
  }
  return entries;
}
