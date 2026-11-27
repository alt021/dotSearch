/**
 * 页头菜单（popup）
 *
 * 在页头小标题「<引擎> — 检索」那一行的末尾放「切换」与「菜单」两个文字按钮：
 *
 * - 「菜单」：该引擎的账户、站内功能入口，以及本脚本自己的「附加设置」。
 *   这些原站入口随顶栏一起被移除，重写后需要一个替代品。
 * - 「切换」：用另一个已安装的 dotSearch 引擎搜索当前关键词。
 *   只有检测到其它版本时才出现（见 core/presence.ts），
 *   且只列出检测到的那些引擎 —— 不列自己，也不列没装的。
 *
 * 两个 popup 共用同一套结构与样式，切换只是把条目从「外链」换成
 * 「同一标签页的搜索结果页地址」。
 *
 * ## 为什么挂在页头而不是自己做浮层
 *
 * 之前试过在屏幕右边缘做抽屉式侧边栏，但那一版引入了一堆麻烦：
 * 要处理贴边触摸区、滑入动画期间目标会移动、隐藏面板撑出横向滚动条等。
 * 改成页头内的 popup 后这些全都不存在 ——
 * 按钮是文档流内的普通元素，位置稳定，也不需要遮罩层。
 *
 * ## 引擎差异在哪里
 *
 * 账户条目与站内入口**全部由引擎适配器提供**（getAccountEntry /
 * getExtraEntries），本模块不再认识「必应」「微软账户」这些概念。
 * 接新引擎时，菜单会自动呈现出该引擎自己的入口 ——
 * 引擎没实现对应钩子，就只是少几条，不会渲染空壳或报错。
 */
import type { Feature } from '../types/feature.js';
import type { EngineAdapter, MenuEntry } from '../types/engine.js';
import { log } from '../core/env.js';
import { getPeerEngines, onPresenceChange, switchUrl } from '../core/presence.js';
import { isQuickSwitchEnabled, QUICK_SWITCH_EVENT } from './settings-store.js';
import { MENU_SLOT_CLASS } from './strip-to-results.js';
import { openSettingsPanel } from './settings-panel.js';

/** 菜单按钮的类名（同时也是幂等判据） */
export const MENU_BUTTON_CLASS = 'se-menu-btn';

/**
 * 「切换」按钮的类名。
 *
 * 与菜单按钮共用 `.se-menu-btn` 的视觉，另外单独标一个类，
 * 供验证脚本区分「哪个按钮是切换」—— 两者文字与行为都不同。
 */
export const SWITCH_BUTTON_CLASS = 'se-switch-btn';

/**
 * 「附加设置」按钮的类名，验证脚本据此定位。
 *
 * 早前这里是「结果过滤设置」的直接入口（se-menu-filter）；
 * 现在过滤设置收进了附加设置弹窗，菜单首项变成一个开关面板的入口。
 */
export const SETTINGS_ENTRY_CLASS = 'se-menu-settings';

/** 弹出面板 id，供 aria-controls 引用 */
const POPUP_ID = 'se-menu-popup';

/** 切换面板 id */
export const SWITCH_POPUP_ID = 'se-switch-popup';

/**
 * 页头按钮簇里单个控件的包裹层。
 *
 * 每个控件（按钮 + 它的 popup）各自包一层，popup 才能贴着**自己的按钮**
 * 弹出；若都挂在整个挂载点上，切换面板会跑到菜单按钮右侧去。
 */
const MENU_ITEM_CLASS = 'se-menu-item';

/**
 * 收集本次菜单要展示的**外链**条目。
 *
 * 顺序即展示顺序：账户条目在最前（它最常被用到），
 * 其后是引擎自己的站内入口。
 *
 * ## 账户条目始终显示
 *
 * 早前「净化链接」还叫「搜索隐私增强」时，开启后会隐藏账户条目，
 * 意图是让界面不提示身份。但那样做的副作用很糟：
 * 用户反而**无从确认自己的登录状态**（见下文说明）。
 * 该顾虑已随 Cookie 方案一并消失 —— 净化链接只改地址栏，
 * 不影响登录态，也就没有理由再藏账户入口。
 */
function collectEntries(engine: EngineAdapter): MenuEntry[] {
  const entries: MenuEntry[] = [];

  const account = engine.getAccountEntry?.();
  if (account) entries.push(account);

  entries.push(...(engine.getExtraEntries?.() ?? []));
  return entries;
}

/** 当前挂载的清理函数 */
let cleanups: Array<() => void> = [];

/**
 * 页头挂载点与「切换」入口的状态，供设置面板改动开关后即时响应。
 *
 * 关闭「快捷切换」时只移除这一个入口；**不能**连带清掉菜单的监听器，
 * 所以「切换」用自己独立的一组清理函数，与菜单那份分开存。
 */
let mountedSlot: HTMLElement | null = null;
let switchItemEl: HTMLElement | null = null;
let switchCleanups: Array<() => void> = [];
/** 最近一次渲染用的上下文，供重新挂载「切换」时使用 */
let lastEngine: EngineAdapter | null = null;
let lastQuery = '';

/**
 * 按当前设置同步「切换」入口的显隐。
 *
 * 打开时若页面上确实有别的产物就补建；关闭时把入口连同它自己
 * 注册的 document 级监听器一起撤掉（只 remove 节点会留下悬空监听器）。
 *
 * 由 `QUICK_SWITCH_EVENT` 触发（见 `settings-store.setQuickSwitchEnabled`），
 * 让开关变化**当场生效**，不必让用户自己意识到"要刷新一次"。
 * 两者经事件解耦，避免 settings-panel 反向依赖本模块。
 */
function syncQuickSwitchEntry(): void {
  const slot = mountedSlot;
  if (!slot || !lastEngine) return;

  const enabled = isQuickSwitchEnabled();

  if (!enabled) {
    // 关闭：撤掉入口与它自己的监听器，其余页头元素一概不动
    for (const off of switchCleanups) off();
    switchCleanups = [];
    switchItemEl?.remove();
    switchItemEl = null;
    return;
  }

  // 开启：已经在了就不重复建（幂等）
  if (switchItemEl?.isConnected) return;
  const off: Array<() => void> = [];
  const item = buildSwitchItem(lastEngine, lastQuery, off);
  if (!item) return;
  switchItemEl = item;
  switchCleanups = off;
  slot.prepend(item);
}

export const toolMenu: Feature = {
  id: 'tool-menu',
  name: '页头菜单',
  description: '在页头小标题行末提供切换引擎、账户与站内功能入口。',
  engines: 'all',

  supports() {
    return true;
  },

  onNavigate({ engine, query }) {
    const slot = document.querySelector<HTMLElement>(`.${MENU_SLOT_CLASS}`);
    if (!slot) {
      // 页面尚未重写或页头结构变了，不静默失败
      log.warn('未找到菜单挂载点，页头菜单未挂载');
      return;
    }
    // 幂等：已挂载则不重复插入
    if (slot.querySelector(`.${MENU_BUTTON_CLASS}`)) return;

    const off: Array<() => void> = [];

    // 供「快捷切换」开关在本次会话里动态增删「切换」入口
    mountedSlot = slot;
    lastEngine = engine;
    lastQuery = query;

    /*
     * 「切换」在「菜单」左侧。
     * 只有本页出现了别的产物时才建，只有自己一个版本时这里什么都不加 ——
     * 菜单里也不会凭空多出一个点了没反应的入口。
     *
     * 另外还受「快捷切换」开关控制（见 settings-store 的 quickSwitch）：
     * 关闭后不建这个入口，但**联动本身照常进行**（登记与检测都不受影响），
     * 因此这里只是不渲染，不是把产物联动关掉。
     * 监听器单独存一份，关开关时才能只撤掉它而保留菜单的。
     */
    const switchOff: Array<() => void> = [];
    const switchItem = isQuickSwitchEnabled()
      ? buildSwitchItem(engine, query, switchOff)
      : null;
    if (switchItem) {
      switchItemEl = switchItem;
      switchCleanups = switchOff;
      slot.append(switchItem);
    }

    /*
     * 百度版没有账户 / Rewards / 搜索设置等条目，
     * popup 里只会剩「附加设置」一项。直接把按钮接到设置面板，
     * 不再为单项菜单多做一层展开与收起。
     *
     * 注意这只影响「菜单」这一半：切换仍然需要 popup。
     */
    const menuItem = document.createElement('div');
    menuItem.className = MENU_ITEM_CLASS;

    if (engine.directSettingsMenu) {
      menuItem.append(buildDirectSettingsButton(engine));
      log.info('页头设置按钮已挂载');
    } else {
      const { button, popup } = buildMenu(engine);
      menuItem.append(button, popup);
      wire(button, popup, off);
      log.info('页头菜单已挂载');
    }

    slot.append(menuItem);

    /*
     * 同伴产物可能比本脚本晚注入（执行顺序不保证）。
     * 那时页头已经建好，收到登记事件后再补一个切换按钮。
     *
     * 「快捷切换」关闭时不补建 —— 监听器本身仍挂着（开销可忽略），
     * 但用户若在会话中途重新打开开关，下方同步监听会立即补上。
     */
    off.push(
      onPresenceChange(() => {
        if (!isQuickSwitchEnabled()) return;
        if (slot.querySelector(`.${SWITCH_BUTTON_CLASS}`)) return;
        const lateOff: Array<() => void> = [];
        const late = buildSwitchItem(engine, query, lateOff);
        if (!late) return;
        switchItemEl = late;
        switchCleanups = lateOff;
        slot.prepend(late);
      }),
    );

    /*
     * 「快捷切换」开关变化时即时增删入口。
     * 与上面的成本一样可以忽略；用事件而非直接调用，见 settings-store 的说明。
     */
    const onQuickSwitchChange = (): void => syncQuickSwitchEntry();
    document.addEventListener(QUICK_SWITCH_EVENT, onQuickSwitchChange);
    off.push(() => document.removeEventListener(QUICK_SWITCH_EVENT, onQuickSwitchChange));

    cleanups = off;
  },

  dispose() {
    for (const off of cleanups) off();
    cleanups = [];
    for (const off of switchCleanups) off();
    switchCleanups = [];
    switchItemEl = null;
    mountedSlot = null;
    lastEngine = null;
    lastQuery = '';
    /*
     * 只清掉自己插入的节点，页头其余部分保持不动。
     * 按钮与 popup 都在包裹层里，整层移除即可。
     */
    document.querySelectorAll(`.${MENU_ITEM_CLASS}`).forEach((node) => node.remove());
    document.querySelector(`.${MENU_BUTTON_CLASS}`)?.remove();
    document.getElementById(POPUP_ID)?.remove();
    document.getElementById(SWITCH_POPUP_ID)?.remove();
  },
};

/**
 * 直连「附加设置」的菜单按钮。
 *
 * 视觉上仍是页头右上角的「菜单」，但点击不展开 popup，
 * 而是直接打开设置弹窗。保留同一个 MENU_BUTTON_CLASS，
 * 页头布局与验证脚本都不必为百度单独分支。
 */
function buildDirectSettingsButton(engine: EngineAdapter): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `${MENU_BUTTON_CLASS} se-menu-btn-settings`;
  button.textContent = '菜单';
  button.title = '附加设置';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', '打开附加设置');
  button.addEventListener('click', () => openSettingsPanel({ engine }));
  return button;
}

/**
 * 「切换」按钮与它的弹出面板。
 *
 * 结构与「菜单」完全一致：按钮 → `.se-menu-popup` → `.se-menu-nav` → 条目。
 * 差别只有两点：条目是**已检测到的其它引擎**（不含自己），
 * 以及点击后在同一标签页打开那个引擎的结果页。
 *
 * 没有同伴时返回 null，页头不会出现一个空按钮。
 */
function buildSwitchItem(
  engine: EngineAdapter,
  query: string,
  off: Array<() => void>,
): HTMLElement | null {
  const peers = getPeerEngines(engine.id);
  if (peers.length === 0) return null;

  const item = document.createElement('div');
  item.className = MENU_ITEM_CLASS;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = `${MENU_BUTTON_CLASS} ${SWITCH_BUTTON_CLASS}`;
  button.textContent = '切换';
  button.title = '用其它搜索引擎搜索当前关键词';
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', SWITCH_POPUP_ID);

  const popup = document.createElement('div');
  popup.className = 'se-menu-popup';
  popup.id = SWITCH_POPUP_ID;
  popup.setAttribute('role', 'menu');
  // 与菜单一致：收起时用 inert 屏蔽 Tab 与读屏
  popup.toggleAttribute('inert', true);

  const nav = document.createElement('nav');
  nav.className = 'se-menu-nav';
  nav.setAttribute('aria-label', '切换到其它搜索引擎');

  for (const peer of peers) {
    const link = document.createElement('a');
    link.className = 'se-menu-link';
    link.href = switchUrl(peer, query);
    link.setAttribute('role', 'menuitem');
    /*
     * 与菜单里的外链不同：切换是「换一家再搜这个词」，
     * 语义上是替换当前页面，因此留在同一标签页（不设 target）。
     * 文字仍放进 span，理由与菜单条目相同：挡住外部样式表
     * 可能加在链接上的下划线。
     */
    const label = document.createElement('span');
    label.className = 'se-menu-label';
    label.textContent = peer.name;
    link.appendChild(label);
    nav.appendChild(link);
  }

  popup.appendChild(nav);
  item.append(button, popup);
  wire(button, popup, off);
  return item;
}

/** 构建「菜单」按钮与弹出面板 */
function buildMenu(engine: EngineAdapter): { button: HTMLButtonElement; popup: HTMLElement } {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = MENU_BUTTON_CLASS;
  button.textContent = '菜单';
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', POPUP_ID);

  const popup = document.createElement('div');
  popup.className = 'se-menu-popup';
  popup.id = POPUP_ID;
  popup.setAttribute('role', 'menu');
  // 收起时用 inert 屏蔽：否则 Tab 仍会走进去、屏幕阅读器也会读到不可见内容
  popup.toggleAttribute('inert', true);

  const nav = document.createElement('nav');
  nav.className = 'se-menu-nav';
  nav.setAttribute('aria-label', `${engine.name} 功能入口`);

  /*
   * 「附加设置」放最前。
   * 它是本脚本自己的设置入口，与后面几个「原站入口替代品」性质不同，
   * 放最前也最容易被找到。
   */
  nav.appendChild(buildSettingsEntry(engine));

  /*
   * 账户条目与站内入口全部来自适配器，见 collectEntries。
   * 隐私模式下账户条目不渲染（不登出，只是不提示）。
   */
  for (const entry of collectEntries(engine)) {
    const a = document.createElement('a');
    a.className = 'se-menu-link';
    a.href = entry.href;
    // 与结果链接保持一致：新标签页打开，且不泄漏 referrer
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('role', 'menuitem');

    /*
     * 文字放进独立的 span，而不是直接作为 <a> 的文本。
     *
     * 外面套一层 span 并非多余：样式表（浏览器默认、其他扩展、
     * 或本脚本的旧版本残留）常会给 a:hover 加 text-decoration: underline。
     * 而 text-decoration **不会传播进原子行内元素**，
     * 因此把文字放进 display: inline-block 的 span，
     * 那些下划线就到不了文字上 —— 相当于把「链接」与「文字」分开。
     */
    const label = document.createElement('span');
    label.className = 'se-menu-label';
    label.textContent = entry.label;

    a.appendChild(label);
    nav.appendChild(a);
  }

  popup.appendChild(nav);
  return { button, popup };
}

/**
 * 「附加设置」入口。
 *
 * 与其他条目不同，它是 <button> 而非 <a> ——
 * 这里不跳转，只打开一层设置弹窗。
 * 但仍套一层 span，理由与其他条目一致：
 * 挡住外部样式表可能加在链接 / 按钮上的 text-decoration，
 * 那类装饰不会传播进原子行内元素。
 */
function buildSettingsEntry(engine: EngineAdapter): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `se-menu-link ${SETTINGS_ENTRY_CLASS}`;
  button.setAttribute('role', 'menuitem');

  const label = document.createElement('span');
  label.className = 'se-menu-label';
  label.textContent = '附加设置';

  button.appendChild(label);
  button.addEventListener('click', () => {
    openSettingsPanel({ engine });
  });
  return button;
}

/**
 * 绑定开关与关闭行为。
 *
 * 「切换」与「菜单」共用这一份实现 —— 两者的开合、Esc、点外部关闭
 * 都应当完全一致，分开写迟早会有一边忘记处理。
 */
function wire(
  button: HTMLElement,
  popup: HTMLElement,
  off: Array<() => void>,
): void {
  const isOpen = (): boolean => !popup.hasAttribute('inert');

  const setOpen = (open: boolean): void => {
    popup.toggleAttribute('inert', !open);
    popup.classList.toggle('se-menu-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.classList.toggle('se-menu-btn-active', open);
  };

  /*
   * 开关用 pointerdown 而非 click。
   * 与先前侧边栏同一个理由：click 要求按下与松开落在同一元素上，
   * 而菜单展开时按钮下方会插入面板、可能引起重排；
   * pointerdown 在按下瞬间即触发，不受影响。
   * 键盘（Enter / 空格）不产生 pointerdown，故保留 click 并以
   * event.detail === 0 区分，避免鼠标操作被切换两次。
   */
  const toggle = (): void => setOpen(!isOpen());

  button.addEventListener('pointerdown', toggle);
  off.push(() => button.removeEventListener('pointerdown', toggle));

  const onKeyClick = (event: MouseEvent): void => {
    if (event.detail !== 0) return; // 鼠标点击已由 pointerdown 处理
    toggle();
  };
  button.addEventListener('click', onKeyClick);
  off.push(() => button.removeEventListener('click', onKeyClick));

  // 点面板内的条目后收起：链接在新标签页打开，本页不会跳走
  const onLinkClick = (): void => setOpen(false);
  popup.addEventListener('click', onLinkClick);
  off.push(() => popup.removeEventListener('click', onLinkClick));

  // Esc 关闭
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && isOpen()) setOpen(false);
  };
  document.addEventListener('keydown', onKey);
  off.push(() => document.removeEventListener('keydown', onKey));

  // 点击外部关闭（点在按钮或面板内则保留）
  const onDocPointerDown = (event: PointerEvent): void => {
    if (!isOpen()) return;
    const target = event.target as Node | null;
    if (target && (button.contains(target) || popup.contains(target))) return;
    setOpen(false);
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  off.push(() => document.removeEventListener('pointerdown', onDocPointerDown, true));
}
