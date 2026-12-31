// 素材の取り込み元（端末のほか）の一覧。ready が false の取り込み元は、まだ中身が無い（ボタンを出さない）。
// 取り込み元は、どれも同じ形にする（一覧の画面 ui2/import-from.js は、この形だけを使う）:
//   list({folder, search, accept, page, signal}) → {status, entries?: {id, name, folder, size, type}[], next?: string|null}
//   download(entry, {signal, onProgress}) → {status, file?: File}
// NAS を足すとき: google-drive.js と同じ形の nas.js を書き、ログインと一緒に ui2/import-from.js につないで、ready を true にする。
// （編集データの保存先の一覧 cloud-store/destinations.js とは別。CSP と sw.js の宛先の追加も要る。NAS の名前・URL は、リポジトリに書かない。）
export const IMPORT_SOURCES = Object.freeze([
  Object.freeze({ id: 'drive', label: 'Google ドライブ', ready: true }),
  Object.freeze({ id: 'nas', label: 'NAS（準備中）', ready: false })
]);

/** 入力欄の accept（MIME と拡張子の並び）に合うファイルか。 @param {string} accept @param {{name: string, type: string}} file */
export function accepts(accept, file) {
  const parts = String(accept || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return true;
  const name = String(file.name).toLowerCase(), type = String(file.type).toLowerCase();
  return parts.some(p => (p.startsWith('.') ? name.endsWith(p) : p.endsWith('/*') ? type.startsWith(p.slice(0, -1)) : type === p));
}
