const prefix = 'bc-maya:cadastro:1:';
const day = 24 * 60 * 60 * 1000;

export function draftStore(scope, storage) {
  const key = prefix + scope;
  let persistent = true;
  try { storage ??= globalThis.localStorage; } catch { persistent = false; }
  function clear() {
    try { storage?.removeItem(key); } catch { persistent = false; }
  }
  function read() {
    try {
      const raw = storage?.getItem(key);
      if (!raw) return null;
      const item = JSON.parse(raw);
      if (item.until > Date.now() && typeof item.draft?.key === 'string') return item.draft;
    } catch { /* A blocked store or obsolete item must not prevent opening the conversation. */ }
    clear();
    return null;
  }
  function write(draft) {
    try { storage.setItem(key, JSON.stringify({until:Date.now() + day, draft})); }
    catch { persistent = false; }
  }
  return {read, write, clear, get persistent() { return persistent; }};
}
