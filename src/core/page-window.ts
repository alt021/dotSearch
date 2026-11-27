/**
 * 取页面上下文的 `window`。
 *
 * Tampermonkey 沙箱里的 `window` 不是页面 window，写在那里的东西
 * 别的脚本看不见；必须用 `unsafeWindow`（已授权）。
 * 未授权时（控制台调试、验证脚本）退回普通 `window`。
 *
 * 单独成文件是因为它有两处用处：`core/presence.ts`（产物联动登记）
 * 与 `core/sync-channel.ts`（附加设置同步）。两者写进的必须是**同一个**
 * 对象，否则互相读不到 —— 各写一份迟早会有一边漏改，
 * 表现出来是「某个功能时灵时不灵」这种最难查的故障。
 */
export function pageWindow(): Window | null {
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
  } catch {
    /* 未授予 unsafeWindow 时读取会抛 ReferenceError */
  }
  return typeof window !== 'undefined' ? window : null;
}
