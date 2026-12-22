// navigator.storage の persist() の依頼と、persisted()・estimate() の取得。結果は断定せず、取れないときは null。
/** @param {any} storage */
export async function requestPersist(storage) {
  if (!storage || typeof storage.persist !== 'function') return { supported: false, granted: null };
  try { return { supported: true, granted: !!(await storage.persist()) }; } catch (_) { return { supported: true, granted: null }; }
}
/** @param {any} storage */
export async function readPersisted(storage) {
  if (!storage || typeof storage.persisted !== 'function') return null;
  try { return !!(await storage.persisted()); } catch (_) { return null; }
}
/** @param {any} storage */
export async function readEstimate(storage) {
  if (!storage || typeof storage.estimate !== 'function') return null;
  try { const e = await storage.estimate(); return { usage: Number.isFinite(e && e.usage) ? e.usage : null, quota: Number.isFinite(e && e.quota) ? e.quota : null }; } catch (_) { return null; }
}
export const persistText = r => !r.supported ? '使えない（このブラウザーに persist() が無い）' : r.granted === null ? '呼び出しに失敗' : r.granted ? 'true（許可された）' : 'false（許可されなかった。ブラウザーが決める。エラーではない）';
