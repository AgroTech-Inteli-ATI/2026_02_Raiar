// O Node 25+ define um `localStorage` global que fica indisponível sem `--localstorage-file`
// e encobre o armazenamento do jsdom. Nesse caso, os testes usam um armazenamento em memória.
class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

if (typeof window !== 'undefined' && !window.localStorage) {
  Object.defineProperty(window, 'localStorage', {value: new MemoryStorage(), configurable: true});
}
