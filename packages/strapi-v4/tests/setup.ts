import '@testing-library/jest-dom/vitest';

if (typeof window !== 'undefined') {
  const hasWorkingLocalStorage = (() => {
    try {
      return (
        typeof window.localStorage !== 'undefined' &&
        typeof window.localStorage.getItem === 'function' &&
        typeof window.localStorage.setItem === 'function' &&
        typeof window.localStorage.clear === 'function'
      );
    } catch {
      return false;
    }
  })();

  if (!hasWorkingLocalStorage) {
    const store = new Map<string, string>();
    const memoryLocalStorage: Storage = {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        return store.has(key) ? store.get(key)! : null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    };
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: memoryLocalStorage,
    });
  }
}
