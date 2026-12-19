// Loaded by vitest before each test file (configured in vite.config.ts).
// jest-dom matchers are imported globally so tests get
// expect(el).toBeInTheDocument() and friends without per-file imports.
import "@testing-library/jest-dom";
import { beforeEach } from "vitest";

// happy-dom 15 + Node 25 has a known issue where ``window.localStorage``
// is an empty object instead of a real Storage implementation
// (Node's experimental ``--localstorage-file`` feature interferes).
// Polyfill with a Map-backed Storage so our auth tests can exercise
// the same API the production code uses.
function makeStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

Object.defineProperty(window, "localStorage", {
  value: makeStorage(),
  writable: true,
  configurable: true,
});

// No test reaches the network. A fetch a test didn't mock fails at once, the
// way a refused connection does (a TypeError), instead of trying
// localhost:8000: happy-dom 20+ really connects, and prints the refusal.
// Tests that mock fetch (vi.spyOn(globalThis, "fetch")) replace this.

beforeEach(() => {
  window.localStorage.clear();
  globalThis.fetch = (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.reject(new TypeError(`fetch is not mocked in this test: ${url}`));
  };
});
