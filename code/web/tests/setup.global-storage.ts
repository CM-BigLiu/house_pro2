/**
 * Node ≥22 提供实验性全局 localStorage（未传 --localstorage-file 时为 undefined），
 * 会遮蔽 vitest jsdom 环境注入的 window.localStorage，导致存量测试
 * （auth-token-refresh / layout-select 等）报 "Cannot read properties of undefined"。
 * 显式以 jsdom 实现回填全局；仅当全局确为 undefined 时生效，不影响正常环境。
 */
const g = globalThis as unknown as Record<string, unknown>;

function isStorage(v: unknown): v is Storage {
  return !!v && ['getItem', 'setItem', 'removeItem', 'clear'].every((k) => k in (v as object));
}

if (!isStorage(g.localStorage)) {
  const win = (g as { window?: Record<string, unknown> }).window ?? g;
  const candidate = (win as Record<string, unknown>).localStorage;
  if (isStorage(candidate)) {
    g.localStorage = candidate;
  } else {
    // 兜底：内存实现（jsdom 异常时仍可运行纯逻辑测试）
    const store = new Map<string, string>();
    g.localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => void store.clear(),
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    } as unknown as Storage;
  }
}
