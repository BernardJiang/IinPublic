/**
 * Injected into the WebView Jest bundle only (scoped to the bundle, not a page global). The app's
 * webpack build inlines its static process.env reads; Jest runs with NODE_ENV=test. This gives the
 * bundled shared modules and test files the same view on a phone.
 */
export const process = { env: { NODE_ENV: 'test' } as Record<string, string | undefined> };

/**
 * Node names some test files use (`global.fetch = …`, `await new Promise(setImmediate)`); Jest
 * provides both. Test code only: `portable-jest-shim-scope.test.ts` fails if app code ever uses
 * them, since a phone's WebView has neither and this shim would hide that.
 */
export const global = globalThis;
export const setImmediate = (callback: (...args: unknown[]) => void, ...args: unknown[]): ReturnType<typeof setTimeout> =>
  setTimeout(callback, 0, ...args);
