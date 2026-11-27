/**
 * 「附加设置」的配置存储
 *
 * ## 与结果过滤（filter-store）的关系
 *
 * 两者分开存，是因为性质不同：过滤规则是一份**列表**，
 * 附加设置是一组**开关**。混在一个键里会让「加一个开关」变成
 * 「迁移一份旧数据」。
 *
 * ## 三个产物之间怎么互通
 *
 * 脚本级存储按脚本实例隔离（Bing 版读不到 Google 版写的值），
 * 因此单靠 `GM_getValue` 无法让设置跨脚本。互通改由
 * `features/config-sync.ts` 在页面加载时经窗口通道完成，
 * 本模块只需提供「原样导出 / 原样导入」两个口子：
 *
 *   - `exportSettings()` / `exportRules()`：把当前配置序列化给对家；
 *   - `importSettings()` / `importRules()`：把对家的配置写进本脚本存储。
 *
 * 两个口子都**不推进时间戳**（见文件末尾「时间戳」一节），
 * 否则会形成「互相盖」的死循环。
 *
 * ## 未知键的处理
 *
 * 存储里是 JSON 对象，多出来的键会被原样保留 ——
 * 以后加开关（或回滚到旧版本）都不会把别人的设置抹掉。
 */

const STORAGE_KEY = 'search-enhance:settings';

/**
 * 「这份配置最后一次被用户改动」的时间戳单独存一个键。
 *
 * 为什么不塞进 `STORAGE_KEY` 那个对象里：那份 JSON 是测试与
 * 用户排障时直接读的（`localStorage.getItem('search-enhance:settings')`），
 * 多一个内部字段会让「设置项」与「元数据」混在一处，
 * 也容易在规范化时被当成未知键丢掉。单开一个键最省事。
 */
const REVISION_KEY = 'search-enhance:settings-rev';

/**
 * 「快捷切换」开关变化时派发的事件名。
 *
 * 为什么用事件而不是让设置面板直接调 `tool-menu` 的函数：
 * 那会形成 `tool-menu → settings-panel → tool-menu` 的循环依赖。
 * 今日 ebuild 能把它折成同作用域的函数声明、跑起来没问题，
 * 但这种依赖方向本身是错的 —— 设置面板不该反过来依赖页头菜单。
 * 事件把两者解耦：面板只说「这个开关变了」，谁关心谁自己听。
 *
 * 与 `core/presence.ts` 的 `PRESENCE_EVENT` 是同一套做法。
 */
export const QUICK_SWITCH_EVENT = 'dotsearch:quickswitch';

/** 设置项的形状。新增开关时在这里加字段并给默认值 */
export interface Settings {
  /**
   * 净化链接。
   *
   * 开启后把搜索结果页地址栏改写为只保留检索所需参数的形式。
   *
   * 字段名沿用 `privacy` —— 该开关早前叫「搜索隐私增强」，
   * 后来因 Cookie 方案效果不佳而收窄为纯链接净化。
   * 名字没改是为了让已安装用户的设置**平滑延续**：
   * 改字段名会让旧值读不到，用户升完级发现开关变回默认关，
   * 却以为脚本坏了。
   */
  privacy: boolean;

  /**
   * 自动加载更多结果。
   *
   * 开启后，列表底部的「加载更多」进入视口时自动触发，
   * 不再需要逐次点击。单次检索的总量上限由加载更多模块统一控制。
   */
  autoLoadMore: boolean;

  /**
   * 快捷切换。
   *
   * 关闭后页头的「切换」按钮不再出现 —— 只隐藏这一个入口，
   * 产物联动本身（登记、检测）照常进行，其余行为一律不变。
   *
   * 默认**开启**：这一条与其余开关相反。其余开关出厂关闭是为了
   * 「升级后不突然改变用户看到的页面」；而「切换」在加上本开关之前
   * 就一直显示着，若默认关闭，等于升级后把已存在的东西拿走。
   * 因此默认值取 true，保持既有行为不变。
   */
  quickSwitch: boolean;
}

/** 出厂默认值。注意 `quickSwitch` 是唯一默认为 true 的项，理由见其注释 */
const DEFAULTS: Settings = {
  privacy: false,
  autoLoadMore: false,
  quickSwitch: true,
};

/** 共享存储（脚本级、跨源）是否可用 */
function hasSharedStore(): boolean {
  return typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
}

function readShared(): { present: boolean; raw: string | null } {
  if (!hasSharedStore()) return { present: false, raw: null };
  try {
    const value = GM_getValue<unknown>(STORAGE_KEY, null);
    if (value === null || value === undefined) return { present: false, raw: null };
    return { present: true, raw: typeof value === 'string' ? value : JSON.stringify(value) };
  } catch {
    return { present: false, raw: null };
  }
}

function writeShared(raw: string): void {
  if (!hasSharedStore()) return;
  try {
    GM_setValue(STORAGE_KEY, raw);
  } catch {
    /* 写失败不影响本次会话：内存里的状态仍然正确 */
  }
}

function readLocal(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLocal(raw: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    /* 隐私模式等场景可能不可写 */
  }
}

/** 把原始 JSON 解析成设置对象；损坏时返回空对象（由调用方与默认值合并） */
function parse(raw: string | null): Partial<Settings> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Partial<Settings>;
  } catch {
    return {};
  }
}

/** 合并默认值：只认已知键，且必须类型正确，避免脏数据把布尔字段变成字符串 */
function normalize(raw: Partial<Settings>): Settings {
  return {
    privacy: typeof raw.privacy === 'boolean' ? raw.privacy : DEFAULTS.privacy,
    autoLoadMore:
      typeof raw.autoLoadMore === 'boolean' ? raw.autoLoadMore : DEFAULTS.autoLoadMore,
    quickSwitch:
      typeof raw.quickSwitch === 'boolean' ? raw.quickSwitch : DEFAULTS.quickSwitch,
  };
}

/**
 * 读取全部设置。
 *
 * 顺序：共享存储 →（它「从未写过」时）把 localStorage 的镜像搬过去。
 * 与 filter-store 不同，这里不区分「从未写过」与「写成空对象」——
 * 设置对象永远有默认值兜底，不存在「迁移回来一堆旧数据」的问题。
 */
export function getSettings(): Settings {
  const shared = readShared();
  if (shared.present) return normalize(parse(shared.raw));

  const local = parse(readLocal());
  const settings = normalize(local);
  // 首次读到共享存储从未写过：把本地镜像搬过去，此后各源读同一份
  if (Object.keys(local).length > 0) writeShared(JSON.stringify(settings));
  return settings;
}

/** 写入一项设置（其余项保持原样） */
export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  const next: Settings = { ...getSettings(), [key]: value };
  const raw = JSON.stringify(next);
  writeShared(raw);
  writeLocal(raw);
  touchRevision(Date.now());
}

/* -------------------------------------------------------------------------
 * 跨脚本互通：原样导出 / 原样导入
 * ---------------------------------------------------------------------- */

/** 搜索隐私增强是否开启 */
export function isPrivacyEnabled(): boolean {
  return getSettings().privacy;
}

/** 开关搜索隐私增强，返回写入后的状态 */
export function setPrivacyEnabled(enabled: boolean): boolean {
  setSetting('privacy', enabled);
  return enabled;
}

/** 是否开启「自动加载更多结果」 */
export function isAutoLoadMoreEnabled(): boolean {
  return getSettings().autoLoadMore;
}

/** 开关「自动加载更多结果」 */
export function setAutoLoadMoreEnabled(enabled: boolean): void {
  setSetting('autoLoadMore', enabled);
}

/** 是否显示页头的「切换」入口 */
export function isQuickSwitchEnabled(): boolean {
  return getSettings().quickSwitch;
}

/** 开关「快捷切换」（只影响「切换」入口是否显示，不改变联动本身） */
export function setQuickSwitchEnabled(enabled: boolean): void {
  setSetting('quickSwitch', enabled);
  // 通知页头菜单即时增删「切换」入口（两者经事件解耦，见 QUICK_SWITCH_EVENT）
  try {
    document.dispatchEvent(new CustomEvent(QUICK_SWITCH_EVENT, { detail: enabled }));
  } catch {
    /* 事件派发失败不影响设置本身；下次进页仍会按新值渲染 */
  }
}

/* -------------------------------------------------------------------------
 * 时间戳：只由「用户改动」推进
 * ---------------------------------------------------------------------- */

/**
 * 读本脚本这份配置的时间戳。
 *
 * 从未写过时返回 0 —— 它表示「比任何一次真实写入都旧」，
 * 正好让新装 / 旧版升级上来的配置在对家面前处于劣势，
 * 从而被对家那份（若有）覆盖，而不是反过来盖掉别人。
 *
 * ⚠️ **共享存储可用时，它就是唯一来源，不再看 localStorage。**
 * 早先写成「共享存储没读到就退回 localStorage」是错的：
 * localStorage 按源共享，同一页面上三个产物会读到**同一个**时间戳，
 * 于是三家时间戳全部相同、裁决退化，而且上一轮的残留值会一直污染
 * 后续判断（实测表现为「全新的 Google 用默认值盖掉了 Bing 的真实设置」）。
 * 只有在根本没有共享存储时（控制台调试 / 验证脚本）才用 localStorage。
 */
function readRevision(): number {
  const read = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  if (hasSharedStore()) {
    try {
      return read(GM_getValue<unknown>(REVISION_KEY, null));
    } catch {
      return 0;
    }
  }
  try {
    return read(localStorage.getItem(REVISION_KEY));
  } catch {
    return 0;
  }
}

/**
 * 写入时间戳。
 *
 * 只由 `setSetting`（用户真的改了开关）调用。
 * **导入对家配置时绝不能调它** —— 否则每台机器都会把自己那份
 * 打上新时间戳，三家在每次进页时互相加盖，永远收敛不到一起。
 */
function touchRevision(value: number): void {
  if (hasSharedStore()) {
    try {
      GM_setValue(REVISION_KEY, value);
    } catch {
      /* 忽略：写不进只影响同步顺位，不影响本机设置 */
    }
  }
  try {
    localStorage.setItem(REVISION_KEY, String(value));
  } catch {
    /* 隐私模式等场景可能不可写 */
  }
}

/* -------------------------------------------------------------------------
 * 跨脚本互通：原样导出 / 原样导入
 * ---------------------------------------------------------------------- */

/**
 * 导出当前配置，供 `features/config-sync.ts` 发布到窗口通道。
 *
 * 导出的是**规范化后**的对象，而不是存储里的原始字节：
 * 脏数据（被改成字符串的布尔、多出来的未知键）不该跟着同步出去，
 * 否则一家坏了会污染三家。
 */
export function exportSettings(): { raw: string; updatedAt: number } {
  return { raw: JSON.stringify(getSettings()), updatedAt: readRevision() };
}

/**
 * 导入对家的配置，写进本脚本存储，并把时间戳一并带过来。
 *
 * 与 `setSetting` 的区别：
 *   1. 时间戳用的是**对家那份**的值，而不是 `Date.now()`。
 *      这一点是收敛的关键：若这里打一个新时间，每家都会在每次进页时
 *      把自己那份变成「最新」，三家永远互相覆盖。
 *      带上对家的值，则「已采纳」这件事本身可被后续页面看见，
 *      即使最初那份配置的来源不在场，内容也能继续传下去。
 *   2. 不做迁移判断：这是一份明确的、已被对家规范化过的配置。
 *
 * @param updatedAt 对家那份的时间戳
 * @returns 是否真的写入了（内容与本机完全相同时跳过，省一次无谓写盘）
 */
export function importSettings(raw: string, updatedAt: number): boolean {
  const parsed = parse(raw);
  if (Object.keys(parsed).length === 0) return false;

  const incoming = normalize(parsed);
  const next = JSON.stringify(incoming);
  const current = JSON.stringify(getSettings());
  // 内容不同就写；内容相同但时间戳更旧则什么都不用做
  if (current === next) return false;

  writeShared(next);
  writeLocal(next);
  touchRevision(updatedAt);
  return true;
}
