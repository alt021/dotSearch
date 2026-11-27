/**
 * 附加设置的跨脚本互通（编排层）
 *
 * 把 `core/sync-channel.ts`（窗口通道）与两个 store 接起来，
 * 让「净化链接 / 自动加载更多结果 / 结果过滤规则」在
 * Bing / Google / 百度三个产物之间通用。
 *
 * ## 为什么要分「发布」和「采纳」两步，而不是一次搞定
 *
 * 三个产物在同一个页面上是**依次**注入的，注入顺序并不保证
 * （谁先装谁先跑，且可能变化）。如果每个脚本一边发布一边立刻采纳，
 * 先跑的那个会看不到还没发布的对家，于是「最新的一份」可能是错的。
 *
 * 因此拆成两步：
 *
 *   1. `publishAllConfig()` —— 在 `index.ts` 里**同步**调用，
 *      无论本页归不归本引擎管。三个脚本全部跑完这一句之后，
 *      窗口上的登记表才是完整的。
 *   2. `applySyncedConfig()` —— 在真正要读配置之前调用
 *      （`Runner` 等到结果容器出现之后）。此时对家都已发布完毕，
 *      「最新的一份」才有意义。
 *
 * ## 采纳的方向：只往「更新」的方向走
 *
 * 每个脚本都比一次：如果窗口里的赢家**不是自己**，就把赢家的内容
 * 导入自己的存储。因为裁决是全序的（时间戳 → 引擎次序），
 * 三个脚本算出来的赢家必然同一个，最终三家收敛到同一份内容。
 *
 * 自己就是赢家时什么都不做 —— 不能反过来把自己的内容"发布"成新时间，
 * 那会让每次进页都把时间戳刷新一遍，三家永远在互相覆盖。
 */
import { log } from '../core/env.js';
import {
  publishConfig,
  readAllConfig,
  beats,
  type SyncTopic,
  type Winner,
} from '../core/sync-channel.js';
import {
  exportSettings,
  importSettings,
  getSettings,
  type Settings,
} from './settings-store.js';
import { exportRules, importRules, getRules, type FilterRule } from './filter-store.js';

/** 一项配置的读写适配器，让两个 topic 走同一段编排 */
interface TopicAdapter {
  topic: SyncTopic;
  export: () => { raw: string; updatedAt: number };
  import: (raw: string, updatedAt: number) => boolean;
  /**
   * 这份配置是否「用户真的动过」。
   *
   * 只用于一处：三份配置时间戳**都为 0**（刚升级上来、谁都没改过）时，
   * 该采纳哪一份。此时比时间戳没有意义，只能看内容 ——
   * 出厂默认值（全关 / 空列表）说明这个人没动过，
   * 非默认说明他改过，后者更该被尊重。
   * 否则「Bing 版没动过的默认值」会盖掉「Google 版真的开过的开关」，
   * 表现为升级后设置凭空丢了。
   */
  isCustomized: (raw: string) => boolean;
  /** 一句话描述，仅用于日志 */
  label: string;
}

/**
 * 设置「被改动过」的判据：任何一项与出厂默认不同。
 *
 * 注意 `quickSwitch` 的默认值是 **true**（其余是 false），
 * 因此判断方向相反：它等于 false 才算「改过」。
 * 漏掉这一条会让「只关了快捷切换」的那份设置被当成未改动，
 * 升级场景下被别家的默认值盖掉。
 */
const settingsCustomized = (raw: string): boolean => {
  try {
    const value = JSON.parse(raw) as Partial<Settings>;
    return (
      value.privacy === true ||
      value.autoLoadMore === true ||
      value.quickSwitch === false
    );
  } catch {
    return false;
  }
};

/** 规则「被改动过」的判据：列表非空 */
const rulesCustomized = (raw: string): boolean => {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) && value.length > 0;
  } catch {
    return false;
  }
};

const ADAPTERS: TopicAdapter[] = [
  {
    topic: 'settings',
    export: exportSettings,
    import: importSettings,
    isCustomized: settingsCustomized,
    label: '附加设置',
  },
  {
    topic: 'rules',
    export: exportRules,
    import: importRules,
    isCustomized: rulesCustomized,
    label: '过滤规则',
  },
];

/**
 * 从本页所有候选里挑出该采纳的那份。
 *
 * 两轮筛选：
 *   1. **先看有没有改过的**。三份都还是 0（升级上来、谁都没动过）时，
 *      时间戳没有信息量，改过的那份更该被尊重；
 *   2. 在留下的候选里按全序（时间戳 → 引擎次序）取最大。
 *
 * 关键性质：这一步算出来的结果**与「我是谁」无关**，
 * 所以三个脚本各自算出来的赢家必然同一个，最终收敛到同一份内容。
 */
function pickFor(topic: TopicAdapter, candidates: Winner[]): Winner | null {
  const pool =
    candidates.some((c) => topic.isCustomized(c.raw)) && newestStamp(candidates) === 0
      ? candidates.filter((c) => topic.isCustomized(c.raw))
      : candidates;

  let winner: Winner | null = null;
  for (const candidate of pool) {
    if (!winner || beats(candidate, winner)) winner = candidate;
  }
  return winner;
}

function newestStamp(candidates: Winner[]): number {
  return candidates.reduce((max, c) => (c.updatedAt > max ? c.updatedAt : max), 0);
}

/**
 * 把本产物当前的三份配置全部发布到窗口。
 *
 * 在 `index.ts` 里**先于**任何功能执行、且**不区分**本页是否归本引擎管 ——
 * 这是联通的前提，见模块头部的说明。
 */
export function publishAllConfig(engineId: string): void {
  for (const adapter of ADAPTERS) {
    try {
      const entry = adapter.export();
      publishConfig(engineId, adapter.topic, entry);
    } catch (err) {
      // 单项失败不该拖垮其余项，更不该阻塞页面重写
      log.warn(`[配置同步] ${adapter.label}发布失败：`, err);
    }
  }
}

/**
 * 采纳窗口上比本产物更新的配置。
 *
 * 在功能读取配置之前调用（`Runner` 等到结果容器出现之后）。
 * 幂等：内容一致时 `import` 直接返回 false，不会反复写盘。
 *
 * @returns 实际采纳了几项（0 表示本产物已是最新，或页面上只有自己）
 */
export function applySyncedConfig(engineId: string): number {
  let applied = 0;

  for (const adapter of ADAPTERS) {
    try {
      const candidates = readAllConfig(adapter.topic);
      /*
       * 没有候选（页面上谁都没发布，例如只装了一个产物）、
       * 或赢家就是自己 —— 都不需要动。
       */
      if (candidates.length === 0) continue;

      const winner = pickFor(adapter, candidates);
      if (!winner || winner.engineId === engineId) continue;

      if (adapter.import(winner.raw, winner.updatedAt)) {
        applied++;
        log.info(
          `[配置同步] 已从「${winner.engineId}」采纳${adapter.label}` +
            `（时间戳 ${winner.updatedAt}）`,
        );
      }
    } catch (err) {
      log.warn(`[配置同步] ${adapter.label}采纳失败：`, err);
    }
  }

  return applied;
}

/**
 * 读当前生效的全部配置（采纳之后调用才有意义）。
 *
 * 主要给调试与验证脚本用：一次问清「三家是否真的收敛到同一份」。
 */
export function readEffectiveConfig(): { settings: string; rules: string } {
  return {
    settings: JSON.stringify(getSettings()),
    rules: JSON.stringify(getRules()),
  };
}
