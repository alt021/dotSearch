/**
 * 引擎标识清单（唯一来源）
 *
 * 单独成文件、而不是留在 `meta.ts` 里，是为了运行时模块（`core/presence.ts`、
 * `types/engine.ts`）引用它时**只带走这一行数组**。
 *
 * `meta.ts` 在模块顶层调用了 `artifactFor()` / `iconFor()`，
 * esbuild 会把这种调用判为副作用，进而保留整个模块 ——
 * 于是每个产物里都躺着另外几个引擎的 `@match` 字符串与构建常量。
 * 把标识清单拆出来，产物仍然只知道「有哪些引擎」，
 * 而各自的匹配规则只留在构建脚本里。
 */
export const ENGINE_IDS = ['bing', 'google', 'baidu'] as const;
